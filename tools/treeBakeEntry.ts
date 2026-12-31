/* treeBakeEntry.ts - bundler entry for the FW3 static tree bake (no runtime use). */
export { buildTreeData, BUILD_VERSION } from '../src/render/shared/buildData';
export { encodeTreeData, decodeTreeData, treeFileName } from '../src/render/shared/treeBin';
export { profileHash, defaultProfile } from '../src/config/trees/profile';
