import { useLayoutEffect } from 'react';
import { useThree } from '@react-three/fiber';
import { Color, Mesh, MeshBasicMaterial, PlaneGeometry, PMREMGenerator, Scene } from 'three';

/** A small, static reflection studio: no HDR download or per-frame cube capture. */
export function StudioEnvironment() {
  const { gl, scene, invalidate } = useThree();

  useLayoutEffect(() => {
    const studio = new Scene();
    studio.background = new Color('#8193a0');
    const geometry = new PlaneGeometry(1, 1);
    const materials: MeshBasicMaterial[] = [];
    const softbox = (
      position: [number, number, number], size: [number, number],
      color: string, intensity: number
    ) => {
      const material = new MeshBasicMaterial({
        color: new Color(color).multiplyScalar(intensity), toneMapped: false
      });
      materials.push(material);
      const panel = new Mesh(geometry, material);
      panel.position.set(...position);
      panel.scale.set(size[0], size[1], 1);
      panel.lookAt(0, 0, 0);
      studio.add(panel);
    };
    // The broad front card keeps titanium readable; narrow cards describe its
    // machined edges when the viewpoint moves, without noisy chrome reflections.
    softbox([-2.2, 3.0, 8.0], [10.0, 12.0], '#f4f8ff', 1.65);
    softbox([7.0, 0.0, 4.0], [2.0, 10.0], '#c8e7fa', 2.0);
    softbox([-6.5, -3.0, 3.0], [1.5, 8.0], '#e7f0f8', 1.2);
    softbox([0.0, 7.0, 1.0], [8.0, 2.0], '#ffffff', 1.5);

    const generator = new PMREMGenerator(gl);
    let environment;
    try {
      environment = generator.fromScene(studio, 0.025, 0.1, 40, { size: 128 });
    } finally {
      generator.dispose();
      geometry.dispose();
      materials.forEach((material) => material.dispose());
      studio.clear();
    }

    const previousEnvironment = scene.environment;
    const previousIntensity = scene.environmentIntensity;
    scene.environment = environment.texture;
    scene.environmentIntensity = 1.05;
    invalidate();

    return () => {
      if (scene.environment === environment.texture) {
        scene.environment = previousEnvironment;
        scene.environmentIntensity = previousIntensity;
      }
      environment.dispose();
    };
  }, [gl, scene, invalidate]);

  return null;
}
