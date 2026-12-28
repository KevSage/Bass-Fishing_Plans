// src/dev/MapCardPreview.tsx — development only: the Explore map glass card over a stand-in map.
import TabBar from "@/components/shell/TabBar";
import MapLakeCard from "@/features/explore/MapLakeCard";

export default function MapCardPreview() {
  const setup = new URLSearchParams(window.location.search).get("setup") === "1";
  const token = import.meta.env.VITE_MAPBOX_TOKEN;
  const bg = `https://api.mapbox.com/styles/v1/mapbox/satellite-v9/static/-84.0,33.69,13.4,0/500x860@2x?access_token=${token}`;
  return (
    <div style={{ position: "fixed", inset: 0, background: `#0b141d url(${bg}) center/cover` }}>
      <style>{`body{--shell-tabbar:58px}`}</style>
      <MapLakeCard name={new URLSearchParams(window.location.search).get("unnamed") ? null : "Black Shoals Reservoir"}
        lat={33.6905} lng={-84.0005} city="Conyers" state="GA"
        setupMode={setup} onClose={() => {}} />
      <TabBar />
    </div>
  );
}
