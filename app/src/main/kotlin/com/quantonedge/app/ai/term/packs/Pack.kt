package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.term.Feature

/**
 * A data pack: one topic's commands, each drawing real-data visuals it declares in [Feature.visuals].
 * A pack lives in one file (`XxxPack.kt`, `object XxxPack : Pack`) and is picked up by [PackRegistry],
 * which `scripts/kp/gen-registry.py` regenerates from the files in this folder.
 */
interface Pack {
    /** Short topic name, e.g. "Corporate acts wire". */
    val name: String
    val features: List<Feature>
    /** Extra official data hosts this pack reads with Fetch.get, as bare host names. Keep it to exchange / regulator / open-data sources. */
    val hosts: Set<String> get() = emptySet()
}
