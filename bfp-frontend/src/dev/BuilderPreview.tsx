// src/dev/BuilderPreview.tsx — development only: opens Lake Builder in add mode.
import { useEffect } from "react";
import { useNavigate } from "react-router-dom";

export default function BuilderPreview() {
  const navigate = useNavigate();
  useEffect(() => {
    navigate("/lake-builder", { replace: true, state: { mode: "add", lat: 33.6905, lng: -84.0005, city: "Conyers",
      state: "GA", suggestedName: "", returnTo: "/explore" } });
  }, [navigate]);
  return null;
}
