/* cameraFrustum.ts - the camera's view frustum, composed from the camera itself.
 * Purpose: every CPU culler (terrain LOD nodes, grass patches, any future cell
 * kind) tests boxes against the SAME frustum, and needs it BEFORE
 * renderer.render() composes it - a pose frame or a sea pass may cull before the
 * main render of that frame ever runs. One composition, one place.
 * Inputs: the live camera (its projectionMatrix and world matrix).
 * Outputs: `frustum` for intersectsBox/intersectsSphere tests.
 * Invariants: `update` refreshes matrixWorld AND matrixWorldInverse itself: the
 * renderer only keeps matrixWorldInverse current inside render(), so a culler
 * that runs earlier must not trust it.
 * How to change safely: keep the composition order projection x inverse-view;
 * three's Frustum planes read the rows of that product. */
import * as THREE from 'three';

export class CameraFrustum {
  readonly frustum = new THREE.Frustum();
  private readonly projScreen = new THREE.Matrix4();
  private readonly expanded = new THREE.Matrix4();

  /** Recompute from the camera's live matrices. Returns `frustum` for use in an
   * expression. `expandDeg` widens BOTH angular apertures by that many degrees
   * on every side: a culler whose set is only rebuilt when the camera turns
   * `rebuildTurnDeg` must bucket patches that leave the screen within such a
   * turn, or they appear as a band the instant the rebuild lands. Default 0 =
   * the exact frustum. */
  update(camera: THREE.PerspectiveCamera, expandDeg = 0): THREE.Frustum {
    camera.updateMatrixWorld();
    camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    if (expandDeg > 0) {
      const e = THREE.MathUtils.degToRad(expandDeg);
      const halfV = THREE.MathUtils.degToRad(camera.fov / 2);
      const tanHalfV = Math.tan(halfV + e);
      const tanHalfH = Math.tan(Math.atan(Math.tan(halfV) * camera.aspect) + e);
      this.expanded.makePerspective(
        -tanHalfH * camera.near, tanHalfH * camera.near,
        tanHalfV * camera.near, -tanHalfV * camera.near,
        camera.near, camera.far
      );
      this.projScreen.multiplyMatrices(this.expanded, camera.matrixWorldInverse);
    } else {
      this.projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    }
    this.frustum.setFromProjectionMatrix(this.projScreen);
    return this.frustum;
  }
}
