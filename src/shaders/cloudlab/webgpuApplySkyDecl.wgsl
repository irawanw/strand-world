// webgpuApplySkyDecl.wgsl - the apply pass's binding for webgpuSky.wgsl (haze colour).
// The apply pass cannot include all of webgpuCommon.wgsl (its binding 0 is uCommon; apply's
// binding 0 is uApply), so cloudScreenApply.ts lifts `struct Trace` and `fn sstep` out of
// webgpuCommon.wgsl verbatim and places them before this file. Binding 11 is the SAME
// 176-byte trace buffer the screen trace reads.
@group(0) @binding(11) var<uniform> uTrace: Trace;
