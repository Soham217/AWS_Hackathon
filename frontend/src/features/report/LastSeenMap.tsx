import { useEffect, useRef, useState } from 'react';
import { mapContainerId, mapplsReady, removeMap } from '../../lib/mapplsLoader';
import type { LatLng } from './reportApi';

interface Props {
  center: LatLng;
  point: LatLng;
  onPick: (p: LatLng) => void;
}

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Mappls vector map centred on the zone.
 * Tapping the map or dragging the marker moves the last-seen point.
 */
export function LastSeenMap({ center, point, onPick }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<any>(null);
  const markerRef = useRef<any>(null);
  const onPickRef = useRef(onPick);
  useEffect(() => { onPickRef.current = onPick; }, [onPick]);
  // The latest props, so the map's load handler uses current values rather than the first render's.
  const centerRef = useRef(center);
  const pointRef = useRef(point);
  const [mapError, setMapError] = useState<string | null>(null);
  useEffect(() => {
    centerRef.current = center;
    pointRef.current = point;
  }, [center, point]);

  // Initialise the map once
  useEffect(() => {
    let cancelled = false;
    const container = containerRef.current;
    if (!container) return;

    mapplsReady()
      .then(() => {
        if (cancelled || mapRef.current) return;
        try {
          const { mappls } = window;
          const map = new mappls.Map(mapContainerId(container), {
            center: { lat: centerRef.current.lat, lng: centerRef.current.lng },
            zoom: 18,
            zoomControl: true,
            fullscreenControl: false,
            scrollWheelZoom: false,
            location: false,
          });
          mapRef.current = map;

          map.addListener('load', () => {
            if (cancelled) return;
            const marker = new mappls.Marker({
              map,
              position: { lat: pointRef.current.lat, lng: pointRef.current.lng },
              draggable: true,
              popupHtml: '<span style="font-size:12px">Last seen here</span>',
            });
            markerRef.current = marker;

            // getPosition() returns plain { lat, lng } numbers.
            marker.addListener('dragend', () => {
              const pos = marker.getPosition();
              onPickRef.current({ lat: pos.lat, lng: pos.lng });
            });

            // A map click carries the clicked point as e.lngLat.
            map.addListener('click', (e: { lngLat?: { lat: number; lng: number } }) => {
              if (!e?.lngLat) return;
              const pos = { lat: e.lngLat.lat, lng: e.lngLat.lng };
              marker.setPosition(pos);
              onPickRef.current(pos);
            });
          });
        } catch (err) {
          mapRef.current = null;
          setMapError(err instanceof Error ? err.message : 'the map could not start');
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) setMapError(err instanceof Error ? err.message : 'the map SDK did not load');
      });

    return () => {
      cancelled = true;
      removeMap(mapRef.current);
      mapRef.current = null;
      markerRef.current = null;
    };
  }, []);

  // Move the map when the zone changes
  useEffect(() => {
    mapRef.current?.setCenter({ lat: center.lat, lng: center.lng });
  }, [center.lat, center.lng]);

  // Move the marker when the point changes from outside (for example "Use zone centre")
  useEffect(() => {
    markerRef.current?.setPosition({ lat: point.lat, lng: point.lng });
  }, [point.lat, point.lng]);

  return (
    <div className="relative">
      <div
        ref={containerRef}
        className="h-72 w-full overflow-hidden rounded-xl border border-line"
        aria-label="Map: tap to set last-seen location"
      />
      {mapError && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 rounded-xl bg-paper/95 p-6 text-center">
          <span className="text-2xl">🗺️</span>
          <p className="text-sm font-medium text-ink">The map could not start</p>
          <p className="max-w-xs text-xs leading-5 text-muted">
            The middle of the chosen area will be used as the last-seen point. You can still send the report.
          </p>
        </div>
      )}
    </div>
  );
}
