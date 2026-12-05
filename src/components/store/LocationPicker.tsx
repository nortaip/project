import { useEffect, useState } from 'react';
import { MapContainer, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import { Crosshair, MapPin } from 'lucide-react';

const BAKU: [number, number] = [40.4093, 49.8671];

function Watch({ onMove }: { onMove: (lat: number, lng: number) => void }) {
  const map = useMapEvents({
    moveend: () => {
      const c = map.getCenter();
      onMove(c.lat, c.lng);
    },
  });
  return null;
}

function FlyTo({ to }: { to: [number, number] | null }) {
  const map = useMap();
  useEffect(() => {
    if (to) map.setView(to, 17);
  }, [to, map]);
  return null;
}

/**
 * Çatdırılma nöqtəsi: xəritəni sürüşdürüb mərkəzdəki pini evin üstünə
 * gətirmək; «Olduğum yer» — brauzerin cari mövqeyi.
 */
export default function LocationPicker({
  value,
  onChange,
}: {
  value: { lat: number; lng: number } | null;
  onChange: (v: { lat: number; lng: number }) => void;
}) {
  const [fly, setFly] = useState<[number, number] | null>(null);
  const [locating, setLocating] = useState(false);

  const locate = () => {
    if (!navigator.geolocation) return;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setLocating(false);
        const v: [number, number] = [p.coords.latitude, p.coords.longitude];
        setFly(v);
        onChange({ lat: v[0], lng: v[1] });
      },
      () => setLocating(false),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
    );
  };

  useEffect(() => {
    if (!value) locate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="relative h-56 rounded-2xl overflow-hidden border border-border">
      <MapContainer
        center={value ? [value.lat, value.lng] : BAKU}
        zoom={value ? 17 : 12}
        className="absolute inset-0 z-0"
        zoomControl={false}
        // Xəritə düz qalır — yalnız sürüşdürmə və zoom
        touchZoom
        scrollWheelZoom
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OSM</a>'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <Watch onMove={(lat, lng) => onChange({ lat, lng })} />
        <FlyTo to={fly} />
      </MapContainer>
      <MapPin
        size={36}
        className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-full text-brand-600 drop-shadow z-[400] pointer-events-none"
        fill="currentColor"
        stroke="white"
      />
      <button
        type="button"
        onClick={locate}
        className="absolute right-2 bottom-2 z-[400] bg-white rounded-xl shadow px-3 py-2 text-xs font-bold text-ink flex items-center gap-1"
      >
        <Crosshair size={14} /> {locating ? 'Axtarılır...' : 'Olduğum yer'}
      </button>
    </div>
  );
}
