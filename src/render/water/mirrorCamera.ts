/* mirrorCamera.ts - the mirrored camera for the planar-reflection pass.
 * Purpose: `water.frag` mirrors the scene about the sea plane: this camera draws
 * the scene as seen from the camera's reflection in y = seaLevelM, with an
 * OBLIQUE near plane exactly on the mirror plane (Lengyel's clipping-plane
 * trick, the same math as three's Reflector and ultra-water's
 * engine/PlanarReflection.js), so nothing below the water is drawn or paid for.
 * Inputs: the real camera (perspective) and the sea level; nothing allocates in
 * the steady state - all scratch vectors are fields.
 * Outputs: `camera` (already updated: world matrix + oblique projection) and
 * `writeTexMatrix()`, the clip-space -> texture-space matrix `uReflMatrix` that
 * lets the water shader sample the mirror by world position.
 * Invariants: `camera` is reused across frames; callers must read it during the
 * same frame (nothing else may hold it). The projection is COPIED from the real
 * camera and then bent - the real camera's matrices are never touched. The
 * tex-space matrix uses the y half-space three's shader convention expects.
 * PORT EDITS (WebGPU): Lengyel's oblique near plane is written for GL clip z in
 *   [-1,1]. In `update(src, seaLevelM, coordinateSystem)` the WebGPU [0,1] range
 *   changes q.z (-1 -> 0), q.w ((1+p[10])/p[14] -> p[10]/p[14]), the plane scale
 *   (2/dot -> 1/dot) and p[10] (c.z*s+1 -> c.z*s). A point on the plane maps to
 *   clip z = -1 (GL) / 0 (WebGPU); `mirrorCamera.test.ts` pins both.
 * How to change safely: the oblique-projection block is the standard Lengyel
 * construction; derive q from the CURRENT projection elements (p[8]/p[9]/p[10]/
 * p[14]), never cached ones, or a FOV/aspect change desyncs the clip plane. */
import * as THREE from 'three';

export class MirrorCamera {
  /** The reused mirrored camera; valid until the next `update()`. */
  readonly camera = new THREE.PerspectiveCamera();

  private readonly scratchPos = new THREE.Vector3();
  private readonly scratchLook = new THREE.Vector3();
  private readonly scratchTarget = new THREE.Vector3();
  private readonly scratchRot = new THREE.Matrix4();
  private readonly scratchPlane = new THREE.Plane();
  private readonly scratchClip = new THREE.Vector4();
  private readonly scratchQ = new THREE.Vector4();
  private readonly texMatrix = new THREE.Matrix4();
  private readonly worldUp = new THREE.Vector3(0, 1, 0);

  /** Rebuild `camera` for this frame: mirrored position/up, the real camera's
   * far plane and projection, then the mirror plane bent into the near plane. */
  update(src: THREE.Camera, seaLevelM: number,
    coordinateSystem: THREE.CoordinateSystem = src.coordinateSystem): void {
    const srcPersp = src as THREE.PerspectiveCamera;
    const cam = this.camera;
    // Mirror the camera about y = seaLevelM and clip at the plane: bend the
    // projection so the near plane IS the mirror plane, which drops everything
    // under the water.
    this.scratchPos.setFromMatrixPosition(src.matrixWorld);
    this.scratchRot.extractRotation(src.matrixWorld);
    this.scratchLook.set(0, 0, -1).applyMatrix4(this.scratchRot).add(this.scratchPos);
    this.scratchTarget.set(this.scratchLook.x, 2 * seaLevelM - this.scratchLook.y, this.scratchLook.z);
    cam.position.set(this.scratchPos.x, 2 * seaLevelM - this.scratchPos.y, this.scratchPos.z);
    cam.up.copy(this.worldUp).applyMatrix4(this.scratchRot).reflect(this.worldUp);
    cam.lookAt(this.scratchTarget);
    cam.far = srcPersp.far;
    cam.coordinateSystem = coordinateSystem;
    cam.updateMatrixWorld();
    cam.projectionMatrix.copy(srcPersp.projectionMatrix);

    // clip -> texture BEFORE the bend: the mirror buffer holds the scene drawn
    // with the BENT projection, but the sampling transform maps world -> the
    // plain (un-bent) camera projection's [0,1] square, which is what the
    // buffer's pixel grid means.
    this.texMatrix
      .set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(cam.projectionMatrix)
      .multiply(cam.matrixWorldInverse);

    // clip plane -> clip-space bend: solve q for the mirrored projection, scale
    // the plane to it, and write it into the projection's third column.
    this.scratchPlane
      .setFromNormalAndCoplanarPoint(this.worldUp, this.scratchTarget.set(this.scratchPos.x, seaLevelM, this.scratchPos.z))
      .applyMatrix4(cam.matrixWorldInverse);
    this.scratchClip.set(
      this.scratchPlane.normal.x,
      this.scratchPlane.normal.y,
      this.scratchPlane.normal.z,
      this.scratchPlane.constant
    );
    const p = cam.projectionMatrix.elements;
    const wgpu = coordinateSystem === THREE.WebGPUCoordinateSystem;
    // WebGPU's near plane is clip z = 0 (not -1), so q.z = 0 and q.w loses the
    // +1; the clip plane scale halves because the depth range is half as long.
    this.scratchQ.set(
      (Math.sign(this.scratchClip.x) + p[8]!) / p[0]!,
      (Math.sign(this.scratchClip.y) + p[9]!) / p[5]!,
      wgpu ? 0 : -1,
      wgpu ? p[10]! / p[14]! : (1 + p[10]!) / p[14]!
    );
    this.scratchClip.multiplyScalar((wgpu ? 1 : 2) / this.scratchClip.dot(this.scratchQ));
    p[2] = this.scratchClip.x;
    p[6] = this.scratchClip.y;
    p[10] = this.scratchClip.z + (wgpu ? 0 : 1);
    p[14] = this.scratchClip.w;
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
  }

  /** clip -> [0,1] texture space (three's y-half-space), written into `out` —
   * the value of `uReflMatrix` for this frame (computed from the UN-BENT
   * projection inside `update`). */
  writeTexMatrix(out: THREE.Matrix4): void {
    out.copy(this.texMatrix);
  }
}
