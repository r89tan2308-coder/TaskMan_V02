import { useEffect, useMemo } from 'react';
import { createStudioDialArcGeometry, studioDialDimensions } from './studioDial';

const NO_RAYCAST = () => undefined;

export function StudioDialProgress({
  x, y, diameter, value
}: { x: number; y: number; diameter: number; value: number }) {
  const track = useMemo(() => createStudioDialArcGeometry(100, diameter, true)!, [diameter]);
  const fill = useMemo(() => createStudioDialArcGeometry(value, diameter), [value, diameter]);
  const { lift } = studioDialDimensions(diameter);
  useEffect(() => () => track.dispose(), [track]);
  useEffect(() => () => fill?.dispose(), [fill]);

  return (
    <group position={[x, y, 0.855]}>
      <mesh name="STUDIO_DayProgress_Track" geometry={track} raycast={NO_RAYCAST}>
        <meshStandardMaterial color="#122835" roughness={0.68} metalness={0.12} />
      </mesh>
      {fill ? <mesh name="STUDIO_DayProgress_Fill" geometry={fill}
        position={[0, 0, lift]} raycast={NO_RAYCAST}>
        <meshStandardMaterial color="#b1e5fb" emissive="#79c9ed" emissiveIntensity={0.48}
          roughness={0.30} metalness={0.12} />
      </mesh> : null}
    </group>
  );
}
