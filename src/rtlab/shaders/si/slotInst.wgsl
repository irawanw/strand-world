// slotInst.wgsl - forest mesh slots (forestSlots.ts). The instance buffer ends with SLOT_N slot
// rows: for each lab tree ti there are FSLOT_K copies, slot s = copy*4 + ti. wto/otw = the slot
// transform S that moves that tree's mesh onto a forest tree (identity when unused), mi =
// (seed, 1 if in use, 0, 0xffffffff). A mesh part (mi.w == 0) of lab tree mi.z gets world =
// S * own transform. Moving a slot writes one row, not every leaf instance.
// Included by siMain.wgsl, heroRaster.wgsl and the hero cull shader (all declare `instances`).

const SLOT_N: u32 = __SLOT_N__u;

/** The slot row s = copy*4 + lab tree ti. */
fn slotRow(s: u32) -> Inst { return instances[arrayLength(&instances) - SLOT_N + s]; }

/** A mesh part's instance with its lab tree's slot transform applied (others unchanged). */
fn slottedInst(i: Inst, copy: u32) -> Inst {
  if (i.mi.w != 0u || i.mi.z >= 4u) { return i; }
  let r = slotRow(copy * 4u + i.mi.z);
  return Inst(i.wto * r.wto, r.otw * i.otw, i.mi);
}

/** Seed for a mesh part's per-tree tint: the forest tree's seed while its slot is in use. */
fn slotSeed(i: Inst, own: u32, copy: u32) -> u32 {
  if (i.mi.w != 0u || i.mi.z >= 4u) { return own; }
  let r = slotRow(copy * 4u + i.mi.z);
  return select(own, r.mi.x, r.mi.y == 1u);
}
