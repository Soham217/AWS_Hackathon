import { useEffect, useRef } from 'react';
import { mapplsReady } from '../../lib/mapplsLoader';
import type { LatLng } from './reportApi';

interface Props {
  center: LatLng;
  point: LatLng;
  onPick: (p: LatLng) => void;
}

/**
 * Mappls 3-D vector map centred on the zone.
 * Tapping / clicking moves the last-seen marker.
 */
export function LastSeenMap({ center, point, onPick }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<unknown>(null);
  const markerRef = useRef<unknown>(null);
  const onPickRef = useRef(onPick);
  useEffect(() => { onPickRef.current = onPick; }, [onPick]);

  // Initialise map once
  useEffect(() => {
    let cancelled = false;
    const container = containerRef.current;
    if (!container) return;

    mapplsReady().then(() => {
      if (cancelled || mapRef.current) return;
      const { mappls } = window;

      const map = new mappls.Map(container, {
        center: { lat: center.lat, lng: center.lng },
        zoom: 18,
        zoomControl: true,
        fullscreenControl: false,
        scrollWheelZoom: false,
        location: false,
      });
      mapRef.current = map;

      // Add draggable marker
      const marker = new mappls.Marker({
        map,
        position: { lat: point.lat, lng: point.lng },
        draggable: true,
        popupHtml: '<span style="font-size:12px">Last seen here</span>',
      });
      markerRef.current = marker;

      // Update position on drag end
      mappls.addListener(marker, 'dragend', () => {
        const pos = marker.getPosition();
        onPickRef.current({ lat: pos.lat(), lng: pos.lng() });
      });

      // Also allow clicking on the map to move the marker
      mappls.addListener(map, 'click', (e: { latlng: { lat: number; lng: number } }) => {
        const pos = { lat: e.latlng.lat, lng: e.latlng.lng };
        marker.setPosition(pos);
        onPickRef.current(pos);
      });
    });

    return () => {
      cancelled = true;
      // Mappls SDK does not expose a `.remove()` on the map instance in v3;
      // clearing the container innerHTML is the safe teardown.
      if (container) container.innerHTML = '';
      mapRef.current = null;
      markerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Fly map to new centre when zone changes
  useEffect(() => {
    if (!mapRef.current) return;
    (mapRef.current as { setCenter: (c: LatLng) => void }).setCenter({ lat: center.lat, lng: center.lng });
  }, [center.lat, center.lng]);

  // Move marker when point prop changes externally (e.g. "Use zone centre" button)
  useEffect(() => {
    if (!markerRef.current) return;
    (markerRef.current as { setPosition: (p: LatLng) => void }).setPosition({ lat: point.lat, lng: point.lng });
  }, [point.lat, point.lng]);

  return (
    <div
      ref={containerRef}
      className="h-72 w-full rounded-xl border border-slate-200 overflow-hidden"
      aria-label="Map: tap to set last-seen location"
    />
  );
}
