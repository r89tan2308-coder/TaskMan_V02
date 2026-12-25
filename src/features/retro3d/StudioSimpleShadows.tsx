import { useEffect, useMemo } from 'react';
import { Color, PlaneGeometry, ShaderMaterial, Vector2 } from 'three';
import { studioSimpleShadowParameters, type StudioSimpleShadowOptions } from './studioSimpleShadow';

// All instances share four vertices and the same compiled shader program. Each
// material holds only its own small uniform set: no texture or render target.
const SHADOW_PLANE = new PlaneGeometry(1, 1);
const NO_RAYCAST = () => undefined;
const VERTEX = /* glsl */`
  varying vec2 vShadowUv;
  void main() {
    vShadowUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const FRAGMENT = /* glsl */`
  uniform vec2 uFootprint;
  uniform vec2 uPlaneSize;
  uniform vec3 uColor;
  uniform float uRadius;
  uniform float uSoftness;
  uniform float uOpacity;
  uniform float uRound;
  varying vec2 vShadowUv;

  float roundedDistance(vec2 p, vec2 halfSize, float radius) {
    vec2 q = abs(p) - halfSize + radius;
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;
  }

  float ellipseDistance(vec2 p, vec2 halfSize) {
    // Gradient-corrected ellipse distance keeps softness in world units even
    // when the caller uses an oval, rather than stretching a circular bitmap.
    float normalizedRadius = length(p / halfSize);
    float gradient = length(p / (halfSize * halfSize));
    return gradient < 0.00001 ? -min(halfSize.x, halfSize.y)
      : normalizedRadius * (normalizedRadius - 1.0) / gradient;
  }

  void main() {
    vec2 p = (vShadowUv - 0.5) * uPlaneSize;
    vec2 halfSize = uFootprint * 0.5;
    float distance = uRound > 0.5 ? ellipseDistance(p, halfSize)
      : roundedDistance(p, halfSize, uRadius);
    float edge = max(fwidth(distance), 0.0001);
    float alpha = uOpacity * (1.0 - smoothstep(-uSoftness * 0.35 - edge, uSoftness + edge, distance));
    if (alpha < 0.001) discard;
    gl_FragColor = vec4(uColor, alpha);
    #include <colorspace_fragment>
  }
`;

/**
 * Fixed contact shadow under a module. width/height describe its footprint;
 * softness adds a fading margin outside it. Place on the stationary receiving
 * surface, just above that surface and below the raised object, not in its
 * animated cap group. The object depth-occludes the shadow's solid centre.
 */
export function StudioSimpleShadow({
  width, height, position, shape = 'rounded', opacity = 0.16, softness = 0.075
}: StudioSimpleShadowOptions & { position: [number, number, number] }) {
  const parameters = useMemo(() => studioSimpleShadowParameters({ width, height, shape, opacity, softness }),
    [width, height, shape, opacity, softness]);
  const material = useMemo(() => new ShaderMaterial({
    name: 'StudioSimpleContactShadow',
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: {
      uFootprint: { value: new Vector2(parameters.width, parameters.height) },
      uPlaneSize: { value: new Vector2(parameters.planeWidth, parameters.planeHeight) },
      uColor: { value: new Color('#142632') },
      uRadius: { value: parameters.radius },
      uSoftness: { value: parameters.softness },
      uOpacity: { value: parameters.opacity },
      uRound: { value: parameters.round ? 1 : 0 }
    },
    transparent: true,
    depthTest: true,
    depthWrite: false,
    toneMapped: false
  }), [parameters]);
  useEffect(() => () => material.dispose(), [material]);

  if (!parameters.visible) return null;
  return <mesh name="STUDIO_SimpleContactShadow" geometry={SHADOW_PLANE} material={material}
    position={position} scale={[parameters.planeWidth, parameters.planeHeight, 1]}
    castShadow={false} receiveShadow={false} raycast={NO_RAYCAST} dispose={null} />;
}
