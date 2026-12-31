// lib/grid.glsl - the terrain node's vertex lattice, shared by the vertex and
// fragment side so the texel-centre mapping is never re-typed as a magic number.
// GRID_N = vertices per node edge; the node draws a GRID_N x GRID_N point grid
// and its height texture has GRID_N texels per edge whose centres sit at
// (i+0.5)/GRID_N. The node therefore spans GRID_N-1 CELLS.
// Invariant: GRID_N MUST equal quadtree.GRID (and terrainNodeStore.GRID_N); the
// TS side owns the number, this chunk mirrors it into GLSL for both stages.
const float GRID_N = 65.0;
