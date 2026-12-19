import { useEffect } from 'react';
import { CircleMarker, MapContainer, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import type { LatLng } from './reportApi';

function Recenter({ center }: { center: LatLng }) {
  const map = useMap();
  useEffect(() => {
    map.setView([center.lat, center.lng]);
  }, [map, center.lat, center.lng]);
  return null;
}

function TapToMove({ onPick }: { onPick: (p: LatLng) => void }) {
  useMapEvents({ click: (e) => onPick({ lat: e.latlng.lat, lng: e.latlng.lng }) });
  return null;
}

/** OpenStreetMap map centred on the zone. Tapping it moves the last seen marker. */
export function LastSeenMap({ center, point, onPick }: { center: LatLng; point: LatLng; onPick: (p: LatLng) => void }) {
  return (
    <MapContainer center={[center.lat, center.lng]} zoom={18} scrollWheelZoom={false} className="h-72 w-full rounded border border-slate-300">
      <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" maxZoom={19} />
      <Recenter center={center} />
      <TapToMove onPick={onPick} />
      <CircleMarker center={[point.lat, point.lng]} radius={10} pathOptions={{ color: '#1d4ed8', fillColor: '#2563eb', fillOpacity: 0.8 }} />
    </MapContainer>
  );
}
