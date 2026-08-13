'use client';

import { Map, Marker, NavigationControl, type LngLat } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef } from 'react';

const KATHMANDU = { lat: 27.7172, lng: 85.324 };

type AddressMapProps = {
  lat: string;
  lng: string;
  onChange: (lat: number, lng: number) => void;
};

function coordinates(lat: string, lng: string) {
  const parsedLat = lat.trim() ? Number(lat) : Number.NaN;
  const parsedLng = lng.trim() ? Number(lng) : Number.NaN;
  return Number.isFinite(parsedLat) && Number.isFinite(parsedLng)
    ? { lat: parsedLat, lng: parsedLng }
    : KATHMANDU;
}

export default function AddressMap({ lat, lng, onChange }: AddressMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<Map | null>(null);
  const markerRef = useRef<Marker | null>(null);
  const onChangeRef = useRef(onChange);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    if (!containerRef.current) return;

    const initial = coordinates(lat, lng);
    const map = new Map({
      container: containerRef.current,
      style: {
        version: 8,
        sources: {
          osm: {
            type: 'raster',
            tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
            tileSize: 256,
            maxzoom: 19,
            attribution: '© OpenStreetMap contributors',
          },
        },
        layers: [{ id: 'osm', type: 'raster', source: 'osm' }],
      },
      center: [initial.lng, initial.lat],
      zoom: 13,
      maxZoom: 18,
      renderWorldCopies: false,
    });
    const marker = new Marker({ color: '#047857', draggable: true })
      .setLngLat([initial.lng, initial.lat])
      .addTo(map);

    const updateAddress = ({ lat: nextLat, lng: nextLng }: LngLat) => {
      onChangeRef.current(nextLat, nextLng);
    };
    marker.on('dragend', () => updateAddress(marker.getLngLat()));
    map.on('click', (event) => {
      marker.setLngLat(event.lngLat);
      updateAddress(event.lngLat);
    });
    map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
    map.getCanvas().setAttribute('aria-label', 'Map for choosing the service address');

    mapRef.current = map;
    markerRef.current = marker;
    return () => {
      marker.remove();
      map.remove();
      markerRef.current = null;
      mapRef.current = null;
    };
    // The map is created once. Prop changes are synchronized below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const next = coordinates(lat, lng);
    if (next.lat < -90 || next.lat > 90 || next.lng < -180 || next.lng > 180) return;
    markerRef.current?.setLngLat([next.lng, next.lat]);
  }, [lat, lng]);

  return (
    <div
      ref={containerRef}
      className="h-72 w-full overflow-hidden rounded-2xl bg-slate-100"
    />
  );
}
