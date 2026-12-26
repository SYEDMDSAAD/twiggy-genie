"use client";
// The live map. The server sends the two roads and the times once. From then on this page works out the rider's place by itself.
import "leaflet/dist/leaflet.css";
import { useEffect, useRef, useState } from "react";
import type { DeliveryView } from "@/lib/domain/delivery";
import { rideAt, type Ride, type RideStep } from "@/lib/domain/ride";
import { decodeRoad } from "@/lib/domain/roads";

const picture = (path: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
const PINS = {
  kitchen: picture('<path d="M7 3v6a2.5 2.5 0 0 0 5 0V3M9.5 3v18M17 21v-8M17 3c-2 1.5-2.5 4-2.5 7a2.5 2.5 0 0 0 2.5 3z"/>'),
  home: picture('<path d="M4 11.5 12 4.5l8 7M6.5 9.5V19h11V9.5"/>'),
  rider: picture(
    '<circle cx="6" cy="17" r="2.5"/><circle cx="18" cy="17" r="2.5"/><path d="M8.5 17H14c0-3.5 1-5.5 3-6.5L15.5 6H13M3.5 14c.5-2 2-3 4-3H12"/>',
  ),
};
const COLOURS = { road: "#17713f", edge: "#ffffff", dots: "#0f3029" };

function RideMap({ ride, ahead }: { ride: Ride; ahead: React.RefObject<number> }) {
  const box = useRef<HTMLDivElement>(null);
  const { to_kitchen, to_you } = ride;
  useEffect(() => {
    let gone = false;
    let stop = () => {};
    void import("leaflet").then(({ default: L }) => {
      if (gone || !box.current) return;
      const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
      const map = L.map(box.current, {
        zoomControl: false,
        scrollWheelZoom: false, // or the page could not be scrolled past the map
        dragging: !L.Browser.mobile,
        keyboard: false,
        zoomSnap: 0.25,
      });
      map.attributionControl.setPrefix(false);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>',
      }).addTo(map);
      const road = decodeRoad(to_you);
      const edge = L.polyline(road, { color: COLOURS.edge, weight: 10, interactive: false }).addTo(map);
      const line = L.polyline(road, { color: COLOURS.road, weight: 5, interactive: false }).addTo(map);
      const dots = L.polyline(decodeRoad(to_kitchen), {
        color: COLOURS.dots,
        weight: 4,
        dashArray: "1 9",
        interactive: false,
      }).addTo(map);
      const pin = (kind: keyof typeof PINS, size: number, zIndexOffset: number) =>
        L.marker(road[0], {
          icon: L.divIcon({ html: PINS[kind], className: `pin pin-${kind}`, iconSize: [size, size] }),
          interactive: false,
          keyboard: false,
          zIndexOffset,
        }).addTo(map);
      pin("kitchen", 34, 0);
      pin("home", 34, 0).setLatLng(road.at(-1)!);
      const rider = pin("rider", 42, 1000);

      let seen: RideStep | undefined;
      let drawn = -Infinity;
      let frame = 0;
      const draw = (time: number) => {
        frame = requestAnimationFrame(draw);
        if (time - drawn < (still ? 2_000 : 33)) return;
        drawn = time;
        const now = rideAt(ride, Date.now() + ahead.current);
        rider.setLatLng(now.at);
        if (now.collecting) dots.setLatLngs(now.left);
        else for (const l of [edge, line]) l.setLatLngs(now.left);
        if (now.step === seen) return;
        if (!now.collecting) dots.remove();
        if (now.step === "AT_KITCHEN" && seen) return void (seen = now.step); // nothing new to look at
        // First the way to the kitchen, then the whole way to the person, and at the end the last few streets.
        const view = L.latLngBounds(now.step === "TO_KITCHEN" ? now.left : now.step === "NEAR" ? now.left : road);
        const fit = { padding: [40, 40] as [number, number], maxZoom: 16 };
        if (seen && !still) map.flyToBounds(view, { ...fit, duration: 1.2 });
        else map.fitBounds(view, fit);
        seen = now.step;
      };
      draw(performance.now());
      stop = () => {
        cancelAnimationFrame(frame);
        map.remove();
      };
    });
    return () => {
      gone = true;
      stop();
    };
    // The rest of the ride belongs to these two roads, so it can't change without them.
  }, [to_kitchen, to_you]);
  return <div ref={box} className="ride isolate h-60 overflow-hidden rounded-lg border border-line bg-paper sm:h-72" />;
}

const VEHICLE: Record<string, string> = { bike: "on a bike", scooter: "on a scooter", cycle: "on a cycle", auto: "in an auto" };

/** The map, where the rider is in words, and why it is this rider. */
export function Delivery({ delivery }: { delivery: DeliveryView }) {
  const { ride, rider, why } = delivery;
  const ahead = useRef(0); // how far the server's clock is ahead of this phone's
  const [message, setMessage] = useState(delivery.message);
  useEffect(() => {
    ahead.current = Date.parse(delivery.now) - Date.now();
    setMessage(delivery.message);
    if (!ride) return;
    const timer = setInterval(() => setMessage(rideAt(ride, Date.now() + ahead.current).message), 1_000);
    return () => clearInterval(timer);
  }, [delivery]);
  return (
    // Not a live region: a screen reader would read out every new distance. The steps above it are one.
    <div className="mt-4 grid gap-3" aria-live="off">
      {ride && <RideMap ride={ride} ahead={ahead} />}
      <div className="flex items-start gap-3">
        <span
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-marigold font-display text-xl font-bold"
          aria-hidden
        >
          {rider.name[0]}
        </span>
        <div className="min-w-0">
          <p className="font-semibold tabular-nums">{message}</p>
          <p className="text-[15px] text-ink-2">
            {rider.name}, {VEHICLE[rider.vehicle]}, rated {rider.rating}. {why}
          </p>
        </div>
      </div>
    </div>
  );
}
