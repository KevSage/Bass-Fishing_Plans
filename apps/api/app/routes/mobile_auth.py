# apps/api/app/routes/mobile_auth.py
"""
Mobile authentication endpoints.
Uses Clerk Backend API to verify credentials directly, bypassing the client-side 2FA flow.
"""
import os
import httpx
import jwt # NEW: Import jwt library
from app.services.catch_reresolve import reresolve_quietly
from app.services.catch_weather import schedule_fill, provenance_for_update
from app.services.catches import location_source_for_update
from app.services.session_tokens import authenticated_email
from datetime import datetime, timedelta # NEW: Import datetime for JWT expiration
from typing import Optional, Dict, Any # NEW: Add Dict, Any for JWKS
from fastapi import APIRouter, BackgroundTasks, Header, HTTPException, status # NEW: Add status for HTTP errors
from pydantic import BaseModel, EmailStr

# NEW: Import SubscriberStore for user management
from app.services.subscribers import SubscriberStore

router = APIRouter(prefix="/mobile-auth", tags=["mobile-auth"])

CLERK_SECRET_KEY = os.getenv("CLERK_SECRET_KEY")
# NEW: Secret for signing internal JWTs
JWT_SECRET = os.getenv("JWT_SECRET")
# Backend API base URL (not Frontend API)
CLERK_BACKEND_API = "https://api.clerk.com/v1"

# =============================================================================
# JWT UTILITIES (for internal app tokens)
# =============================================================================

if not JWT_SECRET:
    print("WARNING: JWT_SECRET environment variable is not set. JWT generation/verification will fail.")

def create_jwt(user_id: str, email: str, expires_delta: Optional[timedelta] = None) -> str:
    """Creates a signed JWT for the authenticated user."""
    if not JWT_SECRET:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="JWT_SECRET not configured.")
    
    to_encode = {"sub": user_id, "email": email}
    if expires_delta:
        expire = datetime.utcnow() + expires_delta
    else:
        expire = datetime.utcnow() + timedelta(minutes=60 * 24 * 7) # Default to 1 week
    to_encode.update({"exp": expire.timestamp()})
    
    encoded_jwt = jwt.encode(to_encode, JWT_SECRET, algorithm="HS256")
    return encoded_jwt

def decode_jwt(token: str) -> Optional[Dict[str, Any]]:
    """Decodes and verifies an internal JWT."""
    if not JWT_SECRET:
        return None
    try:
        decoded_payload = jwt.decode(token, JWT_SECRET, algorithms=["HS256"])
        return decoded_payload
    except jwt.PyJWTError:
        return None

# =============================================================================
# REQUEST MODELS
# =============================================================================

class SignInRequest(BaseModel):
    email: EmailStr
    password: str


class SignUpRequest(BaseModel):
    email: EmailStr
    password: str

# NEW: Model for Apple Sign-In request
class AppleSignInRequest(BaseModel):
    identity_token: str
    email: Optional[str] = None  # Apple only provides on FIRST sign-in, null after
    first_name: Optional[str] = None
    last_name: Optional[str] = None


class AuthResponse(BaseModel):
    success: bool
    session_id: Optional[str] = None
    user_id: Optional[str] = None
    token: Optional[str] = None # Our internal JWT
    email: Optional[EmailStr] = None
    error: Optional[str] = None

# Initialize SubscriberStore
_subs_store = SubscriberStore()

# =============================================================================
# APPLE JWKS CACHING
# =============================================================================

import time as _time

# Simple cache for Apple's public keys (refresh every hour)
_apple_keys_cache: Dict[str, Any] = {}
_apple_keys_cache_time: float = 0
_APPLE_KEYS_CACHE_TTL = 3600  # 1 hour

async def get_apple_public_keys() -> Dict[str, Any]:
    """Fetches Apple's public keys for JWT verification with caching."""
    global _apple_keys_cache, _apple_keys_cache_time

    # Return cached keys if still valid
    if _apple_keys_cache and (_time.time() - _apple_keys_cache_time) < _APPLE_KEYS_CACHE_TTL:
        return _apple_keys_cache

    try:
        async with httpx.AsyncClient() as client:
            response = await client.get("https://appleid.apple.com/auth/keys")
            response.raise_for_status()
            _apple_keys_cache = response.json()
            _apple_keys_cache_time = _time.time()
            return _apple_keys_cache
    except httpx.HTTPStatusError as e:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Failed to fetch Apple public keys: {e.response.status_code} - {e.response.text}"
        )
    except httpx.RequestError as e:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Network error fetching Apple public keys: {e}"
        )

# =============================================================================
# APPLE SIGN-IN ENDPOINT
# =============================================================================

@router.post("/apple-sign-in", response_model=AuthResponse)
async def mobile_apple_sign_in(request: AppleSignInRequest):
    """
    Handles Apple Sign-In authentication.
    Verifies the identity token, then signs in or registers the user.
    """
    if not JWT_SECRET:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="JWT_SECRET not configured.")
    if not os.getenv("APPLE_CLIENT_ID"):
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="APPLE_CLIENT_ID not configured.")

    try:
        # 1. Fetch Apple's public keys
        apple_jwks = await get_apple_public_keys()

        # 2. Get the signing key from the identity token
        header = jwt.get_unverified_header(request.identity_token)
        kid = header.get("kid")
        if not kid:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid Apple identity token: missing 'kid'.")

        # Find the matching key in JWKS
        signing_key = None
        for key in apple_jwks.get("keys", []):
            if key.get("kid") == kid:
                from jwt.algorithms import RSAAlgorithm
                signing_key = RSAAlgorithm.from_jwk(key)
                break

        if not signing_key:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=f"Apple public key with kid '{kid}' not found.")

        # 3. Decode and verify the identity token
        decoded_token = jwt.decode(
            request.identity_token,
            signing_key,
            algorithms=["RS256"],
            audience=os.getenv("APPLE_CLIENT_ID"), # Your app's bundle ID (e.g., com.bassclarity.app)
            issuer="https://appleid.apple.com",
            options={"verify_exp": True} # Ensure token is not expired
        )

        # 4. Extract user info from token
        apple_user_id = decoded_token.get("sub")
        email_from_token = decoded_token.get("email")

        if not apple_user_id:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid Apple identity token: missing 'sub'.")

        # Get email from request or token (Apple only sends email on FIRST sign-in)
        provided_email = request.email or email_from_token

        # 5. Find user - first by apple_user_id, then by email
        user = _subs_store.get_by_apple_id(apple_user_id)

        if user:
            # Returning user found by Apple ID
            user_email = user.email
            print(f"[Apple Sign-In] Returning user found: {user_email}")
        elif provided_email:
            # Check if user exists by email (first-time Apple sign-in for existing user)
            user = _subs_store.get(provided_email)
            user_email = provided_email

            if user:
                # Link Apple ID to existing email account
                _subs_store.update_apple_user_id(user_email, apple_user_id)
                print(f"[Apple Sign-In] Linked Apple ID to existing user: {user_email}")
            else:
                # New user - create account (free tier, must purchase via StoreKit for Pro)
                _subs_store.create(
                    email=user_email,
                    first_name=request.first_name,
                    last_name=request.last_name,
                    apple_user_id=apple_user_id,
                    active=False
                )
                print(f"[Apple Sign-In] Created new user (free tier): {user_email}")
        else:
            # No email and user not found by Apple ID
            # This happens if user deleted app data after first sign-in
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Account not found. Please go to Settings > Apple ID > Sign-In & Security > Apps Using Apple ID > Bass Clarity > Stop Using Apple ID, then try signing in again."
            )

        # 6. Generate our internal JWT
        from app.services import session_tokens
        internal_jwt = session_tokens.issue(apple_user_id, user_email)

        return AuthResponse(
            success=True,
            user_id=apple_user_id, # Use Apple's user ID as our internal userId
            email=user_email,
            token=internal_jwt,
            session_id=None # No session_id for this flow, use JWT
        )

    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Apple identity token has expired.")
    except jwt.InvalidTokenError as e:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=f"Invalid Apple identity token: {e}.")
    except Exception as e:
        print(f"[mobile_auth] Apple Sign-In error: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"An unexpected error occurred during Apple Sign-In: {e}"
        )

def get_clerk_headers():
    """Get headers for Clerk Backend API requests."""
    return {
        "Authorization": f"Bearer {CLERK_SECRET_KEY}",
        "Content-Type": "application/json",
    }


@router.post("/sign-in", response_model=AuthResponse)
async def mobile_sign_in(request: SignInRequest):
    """
    Sign in via Clerk Backend API.
    1. Find user by email
    2. Verify password
    3. Return user info for session
    """
    if not CLERK_SECRET_KEY:
        raise HTTPException(status_code=500, detail="Clerk secret key not configured")

    async with httpx.AsyncClient() as client:
        try:
            # Step 1: Find user by email
            users_response = await client.get(
                f"{CLERK_BACKEND_API}/users",
                params={"email_address": request.email},
                headers=get_clerk_headers(),
            )

            if users_response.status_code != 200:
                return AuthResponse(success=False, error="Failed to lookup user")

            users = users_response.json()

            if not users or len(users) == 0:
                return AuthResponse(success=False, error="No account found with this email")

            user = users[0]
            user_id = user.get("id")

            # Step 2: Verify password
            verify_response = await client.post(
                f"{CLERK_BACKEND_API}/users/{user_id}/verify_password",
                json={"password": request.password},
                headers=get_clerk_headers(),
            )

            if verify_response.status_code != 200:
                error_data = verify_response.json()
                error_msg = error_data.get("errors", [{}])[0].get(
                    "long_message", "Invalid password"
                )
                return AuthResponse(success=False, error=error_msg)

            verify_result = verify_response.json()

            if not verify_result.get("verified"):
                return AuthResponse(success=False, error="Invalid password")

            # Step 3: Get user's primary email
            primary_email = None
            email_addresses = user.get("email_addresses", [])
            for email_obj in email_addresses:
                if email_obj.get("id") == user.get("primary_email_address_id"):
                    primary_email = email_obj.get("email_address")
                    break

            if not primary_email and email_addresses:
                primary_email = email_addresses[0].get("email_address")

            # Return success with user info
            # Note: For a full implementation, you'd create a session token here
            # For now, we return user_id which the app can use for authenticated requests
            from app.services import session_tokens
            return AuthResponse(
                success=True,
                user_id=user_id,
                email=primary_email,
                token=session_tokens.issue(user_id, primary_email) if primary_email else None,
            )

        except httpx.HTTPError as e:
            return AuthResponse(success=False, error=f"Network error: {str(e)}")
        except Exception as e:
            return AuthResponse(success=False, error=f"Unexpected error: {str(e)}")


@router.post("/sign-up", response_model=AuthResponse)
async def mobile_sign_up(request: SignUpRequest):
    """
    Sign up via Clerk Backend API.
    Creates a new user directly without email verification.
    """
    if not CLERK_SECRET_KEY:
        raise HTTPException(status_code=500, detail="Clerk secret key not configured")

    async with httpx.AsyncClient() as client:
        try:
            # Check if user already exists
            existing_response = await client.get(
                f"{CLERK_BACKEND_API}/users",
                params={"email_address": request.email},
                headers=get_clerk_headers(),
            )

            if existing_response.status_code == 200:
                existing_users = existing_response.json()
                if existing_users and len(existing_users) > 0:
                    return AuthResponse(
                        success=False,
                        error="An account with this email already exists"
                    )

            # Create new user via Backend API
            create_response = await client.post(
                f"{CLERK_BACKEND_API}/users",
                json={
                    "email_address": [request.email],
                    "password": request.password,
                    "skip_password_checks": False,
                    "skip_password_requirement": False,
                },
                headers=get_clerk_headers(),
            )

            if create_response.status_code not in [200, 201]:
                error_data = create_response.json()
                error_msg = error_data.get("errors", [{}])[0].get(
                    "long_message", "Failed to create account"
                )
                return AuthResponse(success=False, error=error_msg)

            user = create_response.json()
            user_id = user.get("id")

            # Get primary email
            primary_email = None
            email_addresses = user.get("email_addresses", [])
            for email_obj in email_addresses:
                if email_obj.get("id") == user.get("primary_email_address_id"):
                    primary_email = email_obj.get("email_address")
                    break

            if not primary_email and email_addresses:
                primary_email = email_addresses[0].get("email_address")

            from app.services import session_tokens
            return AuthResponse(
                success=True,
                user_id=user_id,
                email=primary_email,
                token=session_tokens.issue(user_id, primary_email) if primary_email else None,
            )

        except httpx.HTTPError as e:
            return AuthResponse(success=False, error=f"Network error: {str(e)}")
        except Exception as e:
            return AuthResponse(success=False, error=f"Unexpected error: {str(e)}")


# =============================================================================
# EMAIL VERIFICATION FOR MOBILE
# =============================================================================

from app.services.verification_codes import verification_store
from app.services.email_service import send_verification_email


class SendVerificationRequest(BaseModel):
    email: EmailStr


class VerifyCodeRequest(BaseModel):
    email: EmailStr
    code: str


class VerificationResponse(BaseModel):
    success: bool
    message: Optional[str] = None
    error: Optional[str] = None


@router.post("/send-verification", response_model=VerificationResponse)
async def send_verification_code(request: SendVerificationRequest):
    """
    Send a 6-digit verification code to the user's email.
    Used for mobile signup flow before payment.
    """
    try:
        # Generate code
        code = verification_store.generate_code(request.email)

        # Send email
        success = send_verification_email(request.email, code)

        if success:
            return VerificationResponse(
                success=True,
                message="Verification code sent to your email"
            )
        else:
            return VerificationResponse(
                success=False,
                error="Failed to send verification email. Please try again."
            )

    except Exception as e:
        print(f"[mobile_auth] send-verification error: {e}")
        return VerificationResponse(
            success=False,
            error="Failed to send verification code"
        )


@router.post("/verify-code", response_model=VerificationResponse)
async def verify_code(request: VerifyCodeRequest):
    """
    Verify the 6-digit code entered by the user.
    Returns success if code is valid and not expired.
    """
    try:
        is_valid = verification_store.verify_code(request.email, request.code)

        if is_valid:
            return VerificationResponse(
                success=True,
                message="Email verified successfully"
            )
        else:
            return VerificationResponse(
                success=False,
                error="Invalid or expired code. Please try again."
            )

    except Exception as e:
        print(f"[mobile_auth] verify-code error: {e}")
        return VerificationResponse(
            success=False,
            error="Verification failed"
        )


# =============================================================================
# MOBILE DATA ENDPOINTS (use email instead of JWT)
# =============================================================================

class MobileStatusRequest(BaseModel):
    email: EmailStr
    user_id: str


@router.post("/status")
async def mobile_member_status(request: MobileStatusRequest, authorization: Optional[str] = Header(None)):
    """
    Get member status for mobile app using email instead of JWT.

    Entitlement logic (production-grade):
    1. FREE_MODE=true → is_member=true (source=free_mode)
    2. entitlement_source="manual" → honor active flag (ignore expiry)
    3. entitlement_source="apple" → active AND expires_at > now AND revoked_at is null
    4. entitlement_source="web" → honor active flag (Stripe handles expiry)
    """
    request.email = await authenticated_email(request.email, authorization, "status")
    # Check FREE_MODE environment variable
    free_mode = os.getenv("FREE_MODE", "false").lower() == "true"

    store = SubscriberStore()
    subscriber = store.get(request.email)

    if free_mode:
        # FREE_MODE: All authenticated users get full member access
        return {
            "email": request.email,
            "is_member": True,
            "has_subscription": True,
            "rate_limit_allowed": True,
            "rate_limit_seconds": 0,
            "stripe_customer_id": None,
            "stripe_subscription_id": None,
            "subscription_status": "active",
            "next_billing_date": None,
            "cancel_at_period_end": False,
            "plan_interval": "month",
            "plan_amount": 10,
            "plans_generated": subscriber.plans_generated if subscriber else 0,
            "entitlement_source": "free_mode",
        }

    # Normal mode: Check entitlement based on source
    if not subscriber:
        return {
            "email": request.email,
            "is_member": False,
            "has_subscription": False,
            "rate_limit_allowed": True,
            "rate_limit_seconds": 0,
            "stripe_customer_id": None,
            "stripe_subscription_id": None,
            "subscription_status": "inactive",
            "next_billing_date": None,
            "cancel_at_period_end": False,
            "plan_interval": "month",
            "plan_amount": 10,
            "plans_generated": 0,
            "entitlement_source": None,
        }

    # Get detailed Apple subscription status (handles expiration/revocation correctly)
    apple_status = store.get_apple_subscription_status(request.email)
    entitlement_source = subscriber.entitlement_source

    # Determine is_member based on entitlement_source
    if entitlement_source == "manual":
        # Manual grants: honor active flag, ignore expiration
        is_member = bool(subscriber.active)
    elif entitlement_source == "apple":
        # Apple: use the detailed status check (active AND not expired AND not revoked)
        is_member = apple_status.get("is_member", False)
    elif entitlement_source == "web":
        # Web/Stripe: honor active flag (Stripe webhooks handle expiration)
        is_member = bool(subscriber.active)
    else:
        # No source set or unknown: fall back to active flag
        is_member = bool(subscriber.active)

    return {
        "email": request.email,
        "is_member": is_member,
        "has_subscription": True,
        "rate_limit_allowed": True,
        "rate_limit_seconds": 0,
        "stripe_customer_id": subscriber.stripe_customer_id,
        "stripe_subscription_id": subscriber.stripe_subscription_id,
        "subscription_status": "active" if is_member else "inactive",
        "next_billing_date": None,
        "cancel_at_period_end": False,
        "plan_interval": "month",
        "plan_amount": 10,
        "plans_generated": subscriber.plans_generated,
        "subscription_expires_at": subscriber.subscription_expires_at,
        "entitlement_source": entitlement_source,
        "apple_environment": apple_status.get("apple_environment") if entitlement_source == "apple" else None,
    }


class MobileCatchesRequest(BaseModel):
    email: EmailStr
    user_id: str
    limit: int = 500       # older builds ask for 500 once; newer page until has_more is false
    offset: int = 0
    lake_key: Optional[str] = None   # one water (Lake Home)


@router.post("/catches")
async def mobile_list_catches(request: MobileCatchesRequest, authorization: Optional[str] = Header(None)):
    """
    List catches for mobile app using email instead of JWT.
    """
    request.email = await authenticated_email(request.email, authorization, "catches")
    from app.services.catches import CatchStore
    from dataclasses import asdict

    catch_store = CatchStore()

    try:
        page = catch_store.page(request.email, request.limit, request.offset, request.lake_key)
        # total = all of the user's catches (was the size of this page); has_more/next_offset to page
        # Photos are private: each comes back as an expiring signed link
        from app.services.storage import sign_media
        return {**page, "catches": sign_media([asdict(c) for c in page["catches"]])}
    except Exception as e:
        print(f"[mobile_auth] catches error: {e}")
        return {"catches": [], "total": 0, "error": str(e)}


# =============================================================================
# MOBILE FAVORITES ENDPOINT
# =============================================================================

@router.post("/favorites")
async def mobile_list_favorites(request: MobileStatusRequest, authorization: Optional[str] = Header(None)):
    """
    List favorite lakes for mobile app using email instead of JWT.
    """
    request.email = await authenticated_email(request.email, authorization, "favorites")
    from app.services.user_lakes import UserLakeStore
    from app.services.custom_lakes import CustomLakeStore

    user_lake_store = UserLakeStore()
    custom_lake_store = CustomLakeStore()

    try:
        favorites = user_lake_store.list_by_user(request.email)

        hydrated = []
        for fav in favorites:
            if fav.lake_type == "known":
                hydrated.append({
                    "lake_id": fav.lake_id,
                    "lake_key": fav.lake_key,
                    "lake_type": "known",
                    "added_at": fav.added_at,
                })
            else:
                lake = custom_lake_store.get(fav.lake_id, request.email)
                if lake:
                    hydrated.append({
                        "lake_id": fav.lake_id,
                        "lake_key": fav.lake_key or f"custom:{fav.lake_id}",
                        "lake_type": "custom",
                        "name": lake.name,
                        "lat": lake.lat,
                        "lng": lake.lng,
                        "city": lake.city,
                        "state": lake.state,
                        "anchors": getattr(lake, "anchors", None),
                        "catch_count": lake.catch_count,
                        "added_at": fav.added_at,
                    })

        return {
            "favorites": hydrated,
            "total": len(hydrated),
        }
    except Exception as e:
        return {"favorites": [], "total": 0, "error": str(e)}


# =============================================================================
# MOBILE REMOVE FAVORITE ENDPOINT
# =============================================================================

class MobileRemoveFavoriteRequest(BaseModel):
    email: EmailStr
    user_id: str
    lake_id: str
    lake_type: str  # 'known', 'custom' or 'usgs' (official USGS water: GNIS or NHD id)


@router.post("/remove-favorite")
async def mobile_remove_favorite(request: MobileRemoveFavoriteRequest, authorization: Optional[str] = Header(None)):
    """
    Remove a lake from favorites for mobile app using email instead of JWT.
    """
    request.email = await authenticated_email(request.email, authorization, "remove-favorite")
    from app.services.user_lakes import UserLakeStore

    if request.lake_type not in ("known", "custom", "usgs"):
        return {"success": False, "error": "lake_type must be 'known', 'custom' or 'usgs'"}

    user_lake_store = UserLakeStore()

    try:
        removed = user_lake_store.remove(request.email, request.lake_id, request.lake_type)
        return {
            "success": removed,
            "removed_id": request.lake_id if removed else None,
        }
    except Exception as e:
        return {"success": False, "error": str(e)}


# =============================================================================
# MOBILE ADD FAVORITE ENDPOINT
# =============================================================================

class MobileAddFavoriteRequest(BaseModel):
    email: EmailStr
    user_id: str
    lake_id: str
    lake_type: str  # 'known', 'custom' or 'usgs' (official USGS water: GNIS or NHD id)
    lat: Optional[float] = None  # the lake's position: tells apart catalog lakes that share a name
    lng: Optional[float] = None


@router.post("/add-favorite")
async def mobile_add_favorite(request: MobileAddFavoriteRequest, authorization: Optional[str] = Header(None)):
    """
    Add a lake to favorites for mobile app using email instead of JWT.
    Free users limited to 1 favorite (home lake).
    """
    request.email = await authenticated_email(request.email, authorization, "add-favorite")
    from app.services.user_lakes import UserLakeStore
    from app.services.custom_lakes import CustomLakeStore
    from app.services.subscribers import SubscriberStore

    if request.lake_type not in ("known", "custom", "usgs"):
        return {"success": False, "error": "lake_type must be 'known', 'custom' or 'usgs'"}

    user_lake_store = UserLakeStore()

    # Check free tier limit: 1 favorite max for non-Pro users
    subscriber_store = SubscriberStore()
    subscriber = subscriber_store.get(request.email)
    # Beta (FREE_MODE): everyone saves freely, same as every other member feature
    is_pro = os.getenv("FREE_MODE", "false").lower() == "true" or bool(subscriber and subscriber.active)

    if not is_pro:
        current_favorites = user_lake_store.list_by_user(request.email)
        if len(current_favorites) >= 1:
            return {
                "success": False,
                "error": "Free users can save 1 lake. Upgrade to Pro for unlimited saved lakes."
            }

    # Verify custom lake exists
    if request.lake_type == "custom":
        custom_lake_store = CustomLakeStore()
        lake = custom_lake_store.get(request.lake_id, request.email)
        if not lake:
            return {"success": False, "error": "Custom lake not found"}

    try:
        added = user_lake_store.add(request.email, request.lake_id, request.lake_type, request.lat, request.lng)
        return {
            "success": True,
            "added": added,
            "lake_id": request.lake_id,
            "lake_type": request.lake_type,
        }
    except Exception as e:
        return {"success": False, "error": str(e)}


# =============================================================================
# MOBILE CUSTOM LAKES ENDPOINT
# =============================================================================

@router.post("/custom-lakes")
async def mobile_list_custom_lakes(request: MobileStatusRequest, authorization: Optional[str] = Header(None)):
    """
    List custom lakes for mobile app using email instead of JWT.
    """
    request.email = await authenticated_email(request.email, authorization, "custom-lakes")
    from app.services.custom_lakes import CustomLakeStore

    custom_lake_store = CustomLakeStore()

    try:
        lakes = custom_lake_store.list_by_user(request.email)

        return {
            "lakes": [
                {
                    "id": lake.id,
                    "name": lake.name,
                    "lat": lake.lat,
                    "lng": lake.lng,
                    "city": lake.city,
                    "state": lake.state,
                    "anchors": getattr(lake, "anchors", None),
                    "catch_count": lake.catch_count,
                    "created_at": lake.created_at,
                }
                for lake in lakes
            ],
            "total": len(lakes),
        }
    except Exception as e:
        return {"lakes": [], "total": 0, "error": str(e)}


class MobileCreateCustomLakeRequest(BaseModel):
    email: EmailStr
    user_id: str
    name: str
    lat: float
    lng: float
    city: Optional[str] = None
    state: Optional[str] = None
    anchors: Optional[list] = None


@router.post("/create-custom-lake")
async def mobile_create_custom_lake(request: MobileCreateCustomLakeRequest, authorization: Optional[str] = Header(None)):
    """
    Create a custom lake for mobile app using email instead of JWT.
    Mirrors the web /custom-lakes POST endpoint logic.
    """
    request.email = await authenticated_email(request.email, authorization, "create-custom-lake")
    from app.services.custom_lakes import CustomLakeStore

    custom_lake_store = CustomLakeStore()
    email = request.email.lower().strip()

    try:
        # If lake has custom boundaries (anchors), skip proximity check
        if request.anchors and len(request.anchors) >= 3:
            existing_lakes = custom_lake_store.list_by_user(email)
            for existing in existing_lakes:
                if existing.name.lower() == request.name.lower():
                    return {
                        "success": True,
                        "lake_id": existing.id,
                        "already_existed": True,
                    }

            lake_id = custom_lake_store.create(
                email=email,
                name=request.name,
                lat=request.lat,
                lng=request.lng,
                city=request.city,
                state=request.state,
                anchors=request.anchors,
            )

            reresolve_quietly(email)  # attach past catches to the new lake
            return {"success": True, "lake_id": lake_id}

        # No boundaries - check for nearby existing lake
        existing = custom_lake_store.find_by_proximity(
            email, request.lat, request.lng, radius_km=0.5
        )

        if existing:
            return {
                "success": False,
                "error": "You already have a named water nearby",
                "existing_lake": {
                    "id": existing.id,
                    "name": existing.name,
                    "lat": existing.lat,
                    "lng": existing.lng,
                    "city": existing.city,
                    "state": existing.state,
                },
            }

        lake_id = custom_lake_store.create(
            email=email,
            name=request.name,
            lat=request.lat,
            lng=request.lng,
            city=request.city,
            state=request.state,
            anchors=request.anchors,
        )

        reresolve_quietly(email)  # attach past catches to the new lake
        return {"success": True, "lake_id": lake_id}

    except Exception as e:
        print(f"[MobileAuth] Create custom lake failed: {e}")
        return {"success": False, "error": str(e)}


class MobileUpdateLakeGeometryRequest(BaseModel):
    email: EmailStr
    user_id: str
    lake_id: str
    anchors: list
    acres: Optional[int] = None


@router.post("/update-lake-geometry")
async def mobile_update_lake_geometry(request: MobileUpdateLakeGeometryRequest, authorization: Optional[str] = Header(None)):
    """
    Update custom lake geometry (boundaries) for mobile app.
    Uses email instead of JWT for authentication.
    """
    request.email = await authenticated_email(request.email, authorization, "update-lake-geometry")
    from app.services.custom_lakes import CustomLakeStore

    custom_lake_store = CustomLakeStore()
    email = request.email.lower().strip()

    try:
        # Verify the lake belongs to this user
        lake = custom_lake_store.get(request.lake_id, email)
        if not lake:
            return {"success": False, "error": "Lake not found or access denied"}

        # Update the geometry. (update_geometry takes no `acres`; passing it raised
        # TypeError, so every mobile outline save failed while returning HTTP 200.)
        updated = custom_lake_store.update_geometry(
            lake_id=request.lake_id,
            email=email,
            anchors=request.anchors,
        )
        if not updated:
            return {"success": False, "error": "Lake not found or access denied"}

        reresolve_quietly(email)  # attach past catches inside the new outline
        return {"success": True}

    except Exception as e:
        print(f"[MobileAuth] Update lake geometry failed: {e}")
        return {"success": False, "error": str(e)}


# =============================================================================
# MOBILE LAKE RESOLUTION ENDPOINT
# =============================================================================

class MobileResolveLakeRequest(BaseModel):
    email: EmailStr
    user_id: str
    lat: float
    lng: float
    radius_km: float = 1.0


@router.post("/resolve-lake")
async def mobile_resolve_lake(request: MobileResolveLakeRequest, authorization: Optional[str] = Header(None)):
    """
    Resolve coordinates to a lake (known or custom) for mobile app.
    Uses email instead of JWT for authentication.

    Priority:
    1. Known lakes (from JSON)
    2. User's custom lakes
    3. Unresolved (return coordinates only)
    """
    request.email = await authenticated_email(request.email, authorization, "resolve-lake")
    from app.routes.lakes import find_known_lake_by_proximity
    from app.services.custom_lakes import CustomLakeStore

    custom_lake_store = CustomLakeStore()

    try:
        # 1. Check known lakes first
        known = find_known_lake_by_proximity(request.lat, request.lng, request.radius_km)

        if known:
            return {
                "resolved": True,
                "lake_type": "known",
                "lake_id": known.get("id") or known.get("name"),
                "lake_key": f"cat:{known['catalog_id']}" if known.get("catalog_id") else None,
                "lake_name": known.get("name"),
                "lat": known.get("lat") or known.get("latitude"),
                "lng": known.get("lng") or known.get("lon") or known.get("longitude"),
                "city": known.get("city"),
                "state": known.get("state"),
            }

        # 2. Check user's custom lakes
        custom = custom_lake_store.find_by_proximity(request.email, request.lat, request.lng, request.radius_km)

        if custom:
            return {
                "resolved": True,
                "lake_type": "custom",
                "lake_id": custom.id,
                "lake_key": f"custom:{custom.id}",
                "lake_name": custom.name,
                "lat": custom.lat,
                "lng": custom.lng,
                "city": custom.city,
                "state": custom.state,
            }

        # 3. Unresolved
        return {
            "resolved": False,
            "lake_type": "unresolved",
            "lake_id": None,
            "lake_name": None,
            "lat": request.lat,
            "lng": request.lng,
            "city": None,
            "state": None,
        }
    except Exception as e:
        print(f"[MobileAuth] Lake resolution failed: {e}")
        return {
            "resolved": False,
            "lake_type": "unresolved",
            "lake_id": None,
            "lake_name": None,
            "lat": request.lat,
            "lng": request.lng,
            "city": None,
            "state": None,
            "error": str(e),
        }


# =============================================================================
# MOBILE PLAN HISTORY ENDPOINT
# =============================================================================

class MobilePlanHistoryRequest(BaseModel):
    email: EmailStr
    user_id: str
    limit: int = 10
    offset: int = 0


@router.post("/plan-history")
async def mobile_plan_history(request: MobilePlanHistoryRequest, authorization: Optional[str] = Header(None)):
    """
    List plan history for mobile app using email instead of JWT.
    """
    request.email = await authenticated_email(request.email, authorization, "plan-history")
    from app.services.plan_history import PlanHistoryStore
    import os

    WEB_BASE_URL = os.getenv("WEB_BASE_URL", "https://bassclarity.com")
    plan_history_store = PlanHistoryStore()

    try:
        plans = plan_history_store.get_user_plans(
            request.email,
            limit=request.limit,
            offset=request.offset
        )

        # Format response with plan_url like the web endpoint does
        formatted_plans = [
            {
                "id": plan["id"],
                "lake_name": plan["lake_name"],
                "lake_key": plan.get("lake_key"),
                "generation_date": plan["generation_date"],
                "plan_type": plan["plan_type"],
                "conditions": plan["conditions"],
                "plan_url": f"{WEB_BASE_URL}/plan?token={plan['plan_link_id']}",
                "planned_start": plan.get("planned_start"),   # the fishing window, when the plan has one
                "planned_end": plan.get("planned_end"),
                "inputs": plan.get("inputs") or {},
            }
            for plan in plans
        ]

        return {
            "plans": formatted_plans,
            "total": len(plans),
            "has_more": len(plans) >= request.limit,
        }
    except Exception as e:
        return {"plans": [], "total": 0, "has_more": False, "error": str(e)}


class DeletePlanRequest(BaseModel):
    email: Optional[str] = None
    plan_id: str


@router.post("/delete-plan")
async def mobile_delete_plan(request: DeletePlanRequest, authorization: Optional[str] = Header(None)):
    """Remove a plan from the angler's Plans list (soft delete: a shared link keeps working)."""
    email = await authenticated_email(request.email, authorization, "delete-plan")
    from app.services.plan_history import PlanHistoryStore
    if not PlanHistoryStore().soft_delete_plan(request.plan_id, email):
        raise HTTPException(status_code=404, detail="Plan not found")
    return {"deleted": True}


# =============================================================================
# PUSH NOTIFICATION DEVICE REGISTRATION
# =============================================================================

class RegisterDeviceRequest(BaseModel):
    email: EmailStr
    user_id: str
    device_token: str
    platform: str = "ios"


class UnregisterDeviceRequest(BaseModel):
    device_token: str


@router.post("/register-device")
async def register_device(request: RegisterDeviceRequest, authorization: Optional[str] = Header(None)):
    """
    Register a device token for push notifications.
    Called after successful sign-in on mobile app.
    """
    request.email = await authenticated_email(request.email, authorization, "register-device")
    from app.services.device_tokens import DeviceTokenStore
    from app.services.user_regions import UserRegionService

    try:
        # Register the device token
        device_store = DeviceTokenStore()
        device_store.register(
            email=request.email,
            device_token=request.device_token,
            platform=request.platform,
        )

        # Compute/update user's region for weather alerts
        region_service = UserRegionService()
        region_service.compute_user_region(request.email)

        return {"success": True, "message": "Device registered for notifications"}

    except Exception as e:
        print(f"[mobile_auth] register-device error: {e}")
        return {"success": False, "error": str(e)}


@router.post("/unregister-device")
async def unregister_device(request: UnregisterDeviceRequest):
    """
    Unregister a device token (e.g., on sign-out or app uninstall).
    """
    from app.services.device_tokens import DeviceTokenStore

    try:
        device_store = DeviceTokenStore()
        device_store.unregister(request.device_token)
        return {"success": True, "message": "Device unregistered"}
    except Exception as e:
        print(f"[mobile_auth] unregister-device error: {e}")
        return {"success": False, "error": str(e)}


# =============================================================================
# MOBILE BILLING CHECKOUT
# =============================================================================

class MobileCheckoutRequest(BaseModel):
    email: EmailStr
    user_id: str


@router.post("/checkout")
async def mobile_checkout(request: MobileCheckoutRequest, authorization: Optional[str] = Header(None)):
    """
    Create a Stripe checkout session for mobile app users.
    Uses email directly instead of JWT verification.
    """
    request.email = await authenticated_email(request.email, authorization, "checkout")
    from app.services.stripe_billing import create_checkout_session

    try:
        # Verify the user exists in Clerk
        async with httpx.AsyncClient() as client:
            user_response = await client.get(
                f"{CLERK_BACKEND_API}/users/{request.user_id}",
                headers=get_clerk_headers(),
            )

            if user_response.status_code != 200:
                return {"success": False, "error": "User not found"}

            user_data = user_response.json()

            # Verify email matches
            email_addresses = user_data.get("email_addresses", [])
            user_emails = [e.get("email_address", "").lower() for e in email_addresses]

            if request.email.lower() not in user_emails:
                return {"success": False, "error": "Email mismatch"}

        # Create Stripe checkout session
        url = create_checkout_session(email=request.email.lower())
        return {"success": True, "url": url}

    except Exception as e:
        print(f"[mobile_auth] checkout error: {e}")
        return {"success": False, "error": str(e)}


# =============================================================================
# STOREKIT IN-APP PURCHASE ACTIVATION (Production-Grade with JWS Verification)
# =============================================================================

from app.services.apple_storekit_jws import (
    verify_and_validate_jws,
    JWSVerificationError,
)


class StoreKitPurchaseRequest(BaseModel):
    email: EmailStr
    user_id: Optional[str] = None
    product_id: str
    transaction_id: str
    jws: str  # StoreKit 2 signed transaction (jwsRepresentation)


@router.post("/activate-storekit-purchase")
async def activate_storekit_purchase(request: StoreKitPurchaseRequest, authorization: Optional[str] = Header(None)):
    """
    Activate Pro subscription after successful StoreKit purchase.

    PRODUCTION-GRADE:
    1. Cryptographically verifies the JWS against Apple's certificate chain
    2. Validates bundleId, productId, expiration, and revocation status
    3. Uses Apple's REAL expiration date (not a guessed TTL)
    4. Records transaction for idempotency (prevents replay attacks)
    5. Validates user_id matches stored apple_user_id (identity binding)

    SECURITY: Idempotency check uses verified_tx.transaction_id (from JWS payload),
    NOT the untrusted request.transaction_id from the client.

    RESPONSE CONTRACT: All responses include consistent fields:
    - Success: { success, is_member, expires_at, entitlement_source }
    - Failure: { success: false, error }
    """
    request.email = await authenticated_email(request.email, authorization, "activate-storekit-purchase")
    try:
        print(f"[StoreKit] Activation request for {request.email}")

        # 1. Verify subscriber exists
        subscriber = _subs_store.get(request.email)
        if not subscriber:
            return {"success": False, "error": "User not found. Please sign in first."}

        # 2. Validate user_id matches stored apple_user_id (identity binding)
        # This prevents activating a subscription on someone else's email
        if request.user_id and subscriber.apple_user_id:
            if request.user_id != subscriber.apple_user_id:
                print(f"[StoreKit] User ID mismatch: request={request.user_id}, stored={subscriber.apple_user_id}")
                return {"success": False, "error": "Account mismatch. Please sign in with the correct account."}

        # 3. Cryptographically verify and validate the JWS FIRST
        # SECURITY: Must verify before checking idempotency to prevent spoofed transaction IDs
        verified_tx, error = verify_and_validate_jws(request.jws)

        if error:
            print(f"[StoreKit] JWS verification failed: {error}")
            return {"success": False, "error": f"Transaction verification failed: {error}"}

        # 4. Verify client transaction_id matches verified payload (defense in depth)
        if request.transaction_id != verified_tx.transaction_id:
            print(f"[StoreKit] Transaction ID mismatch: client={request.transaction_id}, verified={verified_tx.transaction_id}")
            return {"success": False, "error": "Transaction ID mismatch"}

        # 5. Check idempotency using VERIFIED transaction ID (not client-provided)
        if _subs_store.transaction_exists(verified_tx.transaction_id):
            print(f"[StoreKit] Transaction {verified_tx.transaction_id} already processed (idempotent)")
            status = _subs_store.get_apple_subscription_status(request.email)
            return {
                "success": True,
                "is_member": status.get("is_member", False),
                "expires_at": status.get("subscription_expires_at"),
                "entitlement_source": status.get("entitlement_source", "apple"),
                "already_processed": True,
            }

        # 6. Verify original_transaction_id consistency (prevents cross-account entitlement theft)
        # If subscriber already has an Apple subscription, the original_transaction_id must match
        if subscriber.apple_original_transaction_id:
            if subscriber.apple_original_transaction_id != verified_tx.original_transaction_id:
                print(f"[StoreKit] Original transaction ID mismatch: stored={subscriber.apple_original_transaction_id}, verified={verified_tx.original_transaction_id}")
                return {"success": False, "error": "This subscription belongs to a different account."}

        # 8. Record transaction (idempotency + audit)
        _subs_store.record_transaction(
            transaction_id=verified_tx.transaction_id,
            original_transaction_id=verified_tx.original_transaction_id,
            product_id=verified_tx.product_id,
            bundle_id=verified_tx.bundle_id,
            purchase_date=verified_tx.purchase_date.isoformat() if verified_tx.purchase_date else None,
            expiration_date=verified_tx.expiration_date.isoformat() if verified_tx.expiration_date else None,
            revocation_date=verified_tx.revocation_date.isoformat() if verified_tx.revocation_date else None,
            environment=verified_tx.environment,
            email=request.email,
            user_id=request.user_id,
        )

        # 9. Activate subscriber with Apple's real expiration date
        expiration_iso = verified_tx.expiration_date.isoformat() if verified_tx.expiration_date else None

        _subs_store.activate_apple_subscription(
            email=request.email,
            transaction_id=verified_tx.transaction_id,
            original_transaction_id=verified_tx.original_transaction_id,
            product_id=verified_tx.product_id,
            expiration_date=expiration_iso,
            environment=verified_tx.environment,
        )

        print(f"[StoreKit] Pro activated for {request.email}")
        print(f"[StoreKit] Environment: {verified_tx.environment}")
        print(f"[StoreKit] Expires: {expiration_iso}")

        return {
            "success": True,
            "is_member": True,
            "expires_at": expiration_iso,
            "entitlement_source": "apple",
        }

    except JWSVerificationError as e:
        print(f"[StoreKit] JWS error: {e}")
        return {"success": False, "error": str(e)}
    except Exception as e:
        print(f"[StoreKit] Activation error: {e}")
        return {"success": False, "error": "Activation failed. Please try again."}


@router.post("/check-storekit-status")
async def check_storekit_status(request: MobileStatusRequest, authorization: Optional[str] = Header(None)):
    """
    Check if user has active StoreKit subscription.
    Used to restore purchases on app reinstall.
    """
    request.email = await authenticated_email(request.email, authorization, "check-storekit-status")
    try:
        subscriber = _subs_store.get(request.email)
        if not subscriber:
            return {"has_active_subscription": False}

        return {
            "has_active_subscription": subscriber.active,
            "email": request.email
        }

    except Exception as e:
        print(f"[StoreKit] Status check error: {e}")
        return {"has_active_subscription": False, "error": str(e)}


# =============================================================================
# ADMIN/TEST ENDPOINTS FOR NOTIFICATIONS
# =============================================================================

CRON_API_KEY = os.getenv("CRON_API_KEY")


class CronJobRequest(BaseModel):
    api_key: str


@router.post("/run-weather-alerts")
async def run_weather_alerts(request: CronJobRequest):
    """
    Cron job endpoint for weather alerts.
    Called by Render Cron Jobs on Wed & Sat mornings.

    Schedule in Render: 0 7 * * 3,6 (7 AM UTC on Wed & Sat)
    """
    if not CRON_API_KEY:
        return {"error": "CRON_API_KEY not configured", "success": False}

    if request.api_key != CRON_API_KEY:
        return {"error": "Invalid API key", "success": False}

    from app.services.weather_alerts import run_weather_alert_job

    try:
        results = await run_weather_alert_job()
        return {
            "success": True,
            "results": results,
        }
    except Exception as e:
        print(f"[cron] weather alerts error: {e}")
        return {"success": False, "error": str(e)}


@router.post("/test-weather-alert")
async def test_weather_alert(request: MobileStatusRequest, x_admin_password: Optional[str] = Header(None)):
    """
    Test weather alert for a specific user.
    Returns weather conditions and whether an alert would be sent.
    """
    from app.routes.admin import verify_admin
    verify_admin(x_admin_password or "")  # sends pushes to any user: admin only
    from app.services.weather_alerts import test_weather_alert as _test_weather_alert

    try:
        result = await _test_weather_alert(request.email)
        return result
    except Exception as e:
        return {"error": str(e)}


@router.post("/test-achievement-alert")
async def test_achievement_alert(request: MobileStatusRequest, x_admin_password: Optional[str] = Header(None)):
    """
    Test achievement proximity for a specific user.
    Returns all achievement proximities.
    """
    from app.routes.admin import verify_admin
    verify_admin(x_admin_password or "")  # sends pushes to any user: admin only
    from app.services.achievement_alerts import get_all_proximities

    try:
        proximities = get_all_proximities(request.email)
        return {
            "email": request.email,
            "achievements": [
                {
                    "id": p.achievement_id,
                    "name": p.achievement_name,
                    "current": p.current,
                    "threshold": p.threshold,
                    "remaining": p.remaining,
                    "percentage": p.percentage,
                    "message": p.message,
                }
                for p in proximities
            ],
        }
    except Exception as e:
        return {"error": str(e)}


# =============================================================================
# MOBILE CREATE CATCH ENDPOINT
# =============================================================================

class MobileCreateCatchRequest(BaseModel):
    email: EmailStr
    user_id: str
    date: str  # YYYY-MM-DD
    species: str
    lat: Optional[float] = None    # None: no position (GPS off, photo without location)
    lng: Optional[float] = None
    time: Optional[str] = None  # HH:MM
    weight: Optional[float] = None
    length: Optional[float] = None
    lure: Optional[str] = None
    color: Optional[str] = None
    notes: Optional[str] = None
    photo_url: Optional[str] = None
    lake_id: Optional[str] = None
    lake_type: str = "unresolved"  # 'known', 'custom', 'unresolved'
    lake_name: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    source: str = "manual"  # 'camera', 'library', 'manual'
    temp: Optional[float] = None
    wind_speed: Optional[float] = None
    wind_direction: Optional[str] = None
    pressure: Optional[float] = None
    sky_condition: Optional[str] = None
    weather_source: Optional[str] = None  # 'manual' if the angler typed conditions; else server fills
    session_id: Optional[str] = None
    utc_offset_min: Optional[int] = None  # sent by builds that save the local day (catch_dates.py)
    client_id: Optional[str] = None  # one per catch, made at Save; retries return the same row
    location_source: Optional[str] = None   # gps | photo | manual (none when there is no position)


@router.post("/create-catch")
async def mobile_create_catch(request: MobileCreateCatchRequest, background_tasks: BackgroundTasks, authorization: Optional[str] = Header(None)):
    """
    Create a catch for mobile app using email instead of JWT.
    """
    request.email = await authenticated_email(request.email, authorization, "create-catch")
    from app.services.catches import CatchStore

    catch_store = CatchStore()

    try:
        catch_id, created = catch_store.create_or_get(
            email=request.email,
            date=request.date,
            species=request.species,
            lat=request.lat,
            lng=request.lng,
            time=request.time,
            weight=request.weight,
            length=request.length,
            lure=request.lure,
            color=request.color,
            notes=request.notes,
            photo_url=request.photo_url,
            lake_id=request.lake_id,
            lake_type=request.lake_type,
            lake_name=request.lake_name,
            city=request.city,
            state=request.state,
            source=request.source,
            temp=request.temp,
            wind_speed=request.wind_speed,
            wind_direction=request.wind_direction,
            pressure=request.pressure,
            sky_condition=request.sky_condition,
            weather_source=request.weather_source,
            session_id=request.session_id,
            utc_offset_min=request.utc_offset_min,
            client_id=request.client_id,
            location_source=request.location_source,
        )
        if not created:  # a retried save: same row, no second weather fill
            return {"success": True, "catch_id": catch_id, "duplicate": True}
        schedule_fill(background_tasks, catch_id, request.email)  # historical weather + USGS water temp
        return {"success": True, "catch_id": catch_id}
    except Exception as e:
        print(f"[mobile_auth] create catch error: {e}")
        return {"success": False, "error": str(e)}


# =============================================================================
# MOBILE DELETE CATCH ENDPOINT
# =============================================================================

class MobileDeleteCatchRequest(BaseModel):
    email: EmailStr
    user_id: str
    catch_id: str


@router.post("/delete-catch")
async def mobile_delete_catch(request: MobileDeleteCatchRequest, authorization: Optional[str] = Header(None)):
    """
    Delete a catch for mobile app using email instead of JWT.
    """
    request.email = await authenticated_email(request.email, authorization, "delete-catch")
    from app.services.catches import CatchStore

    catch_store = CatchStore()

    try:
        deleted = catch_store.delete(request.catch_id, request.email)
        if deleted:
            from app.routes.media import delete_media_for_catch
            delete_media_for_catch(request.email, request.catch_id)   # its highlight clips go with it
            return {"success": True, "deleted_id": request.catch_id}
        else:
            return {"success": False, "error": "Catch not found or not owned by user"}
    except Exception as e:
        print(f"[mobile_auth] delete catch error: {e}")
        return {"success": False, "error": str(e)}


# =============================================================================
# MOBILE UPDATE CATCH ENDPOINT
# =============================================================================

class MobileUpdateCatchRequest(BaseModel):
    email: EmailStr
    user_id: str
    catch_id: str
    # Catch data fields
    date: str
    time: Optional[str] = None
    species: Optional[str] = None
    weight: Optional[float] = None
    length: Optional[float] = None
    lure: Optional[str] = None
    color: Optional[str] = None
    notes: Optional[str] = None
    photo_url: Optional[str] = None
    lat: Optional[float] = None    # None: the catch has no position
    lng: Optional[float] = None
    location_source: Optional[str] = None
    lake_id: Optional[str] = None
    lake_type: Optional[str] = None
    lake_name: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    source: Optional[str] = None
    # Weather fields
    temp: Optional[float] = None
    wind_speed: Optional[float] = None
    wind_direction: Optional[str] = None
    pressure: Optional[float] = None
    sky_condition: Optional[str] = None
    weather_source: Optional[str] = None
    session_id: Optional[str] = None
    utc_offset_min: Optional[int] = None


@router.post("/update-catch")
async def mobile_update_catch(request: MobileUpdateCatchRequest, background_tasks: BackgroundTasks, authorization: Optional[str] = Header(None)):
    """
    Update a catch for mobile app using email instead of JWT.
    """
    request.email = await authenticated_email(request.email, authorization, "update-catch")
    from app.services.catches import CatchStore

    catch_store = CatchStore()

    # Debug: Log incoming request
    print(f"[mobile_auth] update-catch request: catch_id={request.catch_id}, lat={request.lat}, lng={request.lng}")

    try:
        # Check if catch exists and belongs to user
        existing = catch_store.get(request.catch_id, request.email)
        if not existing:
            return {"success": False, "error": "Catch not found or not owned by user"}

        print(f"[mobile_auth] existing catch: lat={existing.lat}, lng={existing.lng}")

        # Perform update
        updated_catch = catch_store.update(
            catch_id=request.catch_id,
            email=request.email,
            date=request.date,
            time=request.time,
            species=request.species,
            weight=request.weight,
            length=request.length,
            lure=request.lure,
            color=request.color,
            notes=request.notes,
            photo_url=request.photo_url,
            lat=request.lat,
            lng=request.lng,
            lake_id=request.lake_id,
            lake_type=request.lake_type,
            lake_name=request.lake_name,
            city=request.city,
            state=request.state,
            source=request.source,
            temp=request.temp,
            wind_speed=request.wind_speed,
            wind_direction=request.wind_direction,
            pressure=request.pressure,
            sky_condition=request.sky_condition,
            **location_source_for_update(existing, request.lat, request.lng, request.location_source),
            **provenance_for_update(existing, request),
            # Session link only when sent: editing from an older app version keeps it.
            **({"session_id": request.session_id} if request.session_id else {}),
            # NULL when an older build saves: it may have shifted the date again.
            utc_offset_min=request.utc_offset_min,
        )

        if not updated_catch:
            return {"success": False, "error": "Failed to update catch"}
        schedule_fill(background_tasks, request.catch_id, request.email)

        print(f"[mobile_auth] updated catch: lat={updated_catch.lat}, lng={updated_catch.lng}")
        return {"success": True, "catch_id": request.catch_id}
    except Exception as e:
        print(f"[mobile_auth] update catch error: {e}")
        return {"success": False, "error": str(e)}


# =============================================================================
# MOBILE PRESIGNED UPLOAD URL ENDPOINT
# =============================================================================

class MobilePresignedRequest(BaseModel):
    email: EmailStr
    user_id: str
    file_name: str
    content_type: str


@router.post("/presigned")
async def mobile_presigned_url(request: MobilePresignedRequest, authorization: Optional[str] = Header(None)):
    """
    Get presigned upload URL for mobile app using email instead of JWT.
    """
    request.email = await authenticated_email(request.email, authorization, "presigned")
    from app.services.storage import StorageService

    storage = StorageService()

    try:
        data = storage.generate_presigned_url(request.file_name, request.content_type)
        if not data:
            return {"success": False, "error": "Failed to generate upload URL"}
        return {"success": True, **data}
    except Exception as e:
        print(f"[mobile_auth] presigned url error: {e}")
        return {"success": False, "error": str(e)}


# =============================================================================
# SESSION TOKENS (see services/session_tokens.py)
# =============================================================================

class SessionTokenRequest(BaseModel):
    email: EmailStr
    user_id: str


@router.post("/session-token")
async def mobile_session_token(request: SessionTokenRequest):
    """One-time token for installs that signed in before tokens existed.

    The app proves its stored account id: the Apple user id on file for this
    email, or a Clerk user whose primary email matches. Unavailable once
    MOBILE_AUTH_ENFORCE is on (everyone must sign in normally then)."""
    from app.services import session_tokens
    if session_tokens.enforce():
        raise HTTPException(status_code=401, detail="Please sign in again")
    email = request.email.lower().strip()
    uid = request.user_id.strip()

    owner_ok = False
    try:
        sub = _subs_store.get_by_apple_id(uid)
        owner_ok = bool(sub and sub.email.lower() == email)
    except Exception:
        owner_ok = False
    if not owner_ok and uid.startswith("user_") and CLERK_SECRET_KEY:
        try:
            async with httpx.AsyncClient(timeout=10) as client:
                r = await client.get(f"{CLERK_BACKEND_API}/users/{uid}", headers=get_clerk_headers())
            if r.status_code == 200:
                emails = {(e.get("email_address") or "").lower() for e in r.json().get("email_addresses", [])}
                owner_ok = email in emails
        except Exception as e:
            print(f"[session-token] Clerk lookup failed: {e}")
    if not owner_ok:
        raise HTTPException(status_code=401, detail="Please sign in again")
    return {"success": True, "token": session_tokens.issue(uid, email)}


@router.post("/refresh-token")
async def mobile_refresh_token(authorization: Optional[str] = Header(None)):
    """New token for a valid one (the app calls this when its token is over a week old)."""
    from app.services import session_tokens
    tok = (authorization or "")[7:].strip() if (authorization or "").lower().startswith("bearer ") else ""
    payload = session_tokens.verify(tok) if tok else None
    if not payload:
        raise HTTPException(status_code=401, detail="Session expired. Please sign in again.")
    return {"success": True, "token": session_tokens.issue(payload.get("sub") or "", payload["email"])}
