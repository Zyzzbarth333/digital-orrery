// A set of the rail's layer switches, one per key: the state the rail and
// FIND read, a setter that also shows or hides the layer in the scene, and
// a replay for a new scene, which starts at remember.js's DEFAULT_LAYERS
// and so needs only the switches that differ from them.
import { useState } from 'react';

export function useLayer<K extends string>(saved: Readonly<Record<K, boolean>>, defaults: Readonly<Record<K, boolean>>, show: (k: K, on: boolean) => void) {
  const [on, setOn] = useState<Record<K, boolean>>(saved);
  const set = (k: K, v: boolean) => { setOn((s) => ({ ...s, [k]: v })); show(k, v); };
  const replay = () => { for (const k of Object.keys(on) as K[]) if (on[k] !== defaults[k]) show(k, on[k]); };
  return [on, set, replay] as const;
}

// One switch on its own (the irregular moons, the landing sites, the spacecraft).
export function useSwitch(saved: boolean, dflt: boolean, show: (on: boolean) => void) {
  const [on, set, replay] = useLayer({ on: saved }, { on: dflt }, (_k, v) => show(v));
  return [on.on, (v: boolean) => set('on', v), replay] as const;
}
