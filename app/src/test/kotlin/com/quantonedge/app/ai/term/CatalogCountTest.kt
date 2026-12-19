package com.quantonedge.app.ai.term

import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** Writes the catalogue's real counts (by family) to build/kp-catalog.json so they can be reported without guessing. */
class CatalogCountTest {
    @Test fun countsAreWrittenAndEveryVisualIsDistinct() {
        val all = ArtifactCatalog.ALL
        assertTrue(all.map { it.id }.toSet().size == all.size)
        val fams = ArtifactCatalog.Family.entries.map { f -> all.filter { it.family == f } }
        val json = buildString {
            append("{\"total\":${all.size},\"d3\":${all.count { it.d3 }},\"native\":${all.count { !it.d3 }},")
            append("\"commands\":${all.map { it.cmd }.distinct().size},\"chart_types\":${all.filter { it.d3 }.map { it.renderer }.distinct().size},\"families\":[")
            append(ArtifactCatalog.Family.entries.zip(fams).joinToString(",") { (f, s) -> "{\"family\":\"${f.short}\",\"total\":${s.size},\"d3\":${s.count { it.d3 }}}" })
            append("]}")
        }
        File("build").mkdirs(); File("build/kp-catalog.json").writeText(json)
    }

    // the product target: at least 500 real-data visuals, at least 400 of them drawn with D3
    @Test fun theCatalogueMeetsItsTarget() {
        assertTrue("total ${ArtifactCatalog.ALL.size}", ArtifactCatalog.ALL.size >= 500)
        assertTrue("d3 ${ArtifactCatalog.ALL.count { it.d3 }}", ArtifactCatalog.ALL.count { it.d3 } >= 400)
    }
}
