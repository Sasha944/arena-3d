import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

// Моделі з Tripo стиснуті meshopt (EXT_meshopt_compression) — без декодера не відкриються.
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const cache = new Map<string, Promise<GLTF | null>>();

/**
 * Завантажує .glb, якщо файл існує. Vite у dev-режимі на відсутній файл віддає
 * index.html зі статусом 200, тому перевіряємо «магію» glTF-контейнера, а не лише статус.
 */
export function loadGlb(url: string): Promise<GLTF | null> {
  let p = cache.get(url);
  if (!p) {
    p = (async () => {
      try {
        const res = await fetch(url);
        if (!res.ok) return null;
        const buf = await res.arrayBuffer();
        if (buf.byteLength < 12 || new TextDecoder().decode(new Uint8Array(buf, 0, 4)) !== 'glTF') return null;
        const base = url.slice(0, url.lastIndexOf('/') + 1);
        return await loader.parseAsync(buf, base);
      } catch (err) {
        console.warn('[models] не вдалося завантажити', url, err);
        return null;
      }
    })();
    cache.set(url, p);
  }
  return p;
}

/** Перший .glb з переліку, який вдалося завантажити. */
export async function loadFirst(urls: string[]): Promise<{ url: string; gltf: GLTF } | null> {
  for (const url of urls) {
    const gltf = await loadGlb(url);
    if (gltf) return { url, gltf };
  }
  return null;
}

export type ClipName = 'idle' | 'walk' | 'run' | 'jump' | 'shoot' | 'hit' | 'death';

export const CLIP_ALIASES: Record<ClipName, string[]> = {
  idle: ['idle'],
  walk: ['walk'],
  run: ['run', 'sprint'],
  jump: ['jump', 'fall'],
  shoot: ['shoot', 'fire', 'attack'],
  hit: ['hit', 'hurt', 'damage'],
  death: ['death', 'die', 'dead'],
};

export function findClips(clips: THREE.AnimationClip[]): Partial<Record<ClipName, THREE.AnimationClip>> {
  const out: Partial<Record<ClipName, THREE.AnimationClip>> = {};
  for (const name of Object.keys(CLIP_ALIASES) as ClipName[]) {
    const clip = clips.find((c) => CLIP_ALIASES[name].some((a) => c.name.toLowerCase().includes(a)));
    if (clip) out[name] = clip;
  }
  return out;
}
