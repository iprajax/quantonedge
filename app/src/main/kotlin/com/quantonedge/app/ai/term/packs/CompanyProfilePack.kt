package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.term.Feature

/** What a company is and what it has been doing: identity, index memberships, peers, listing age, and its price year annotated with its own filings. */
object CompanyProfilePack : Pack {
    override val name = "Company profile & story"
    override val features: List<Feature> = listOf(
        CompanyProfileIdentity.Profile, CompanyProfileIdentity.Snapshot, CompanyProfileIdentity.Memberships,
        CompanyProfileStory.Storyline, CompanyProfileStory.Acts,
        CompanyProfilePeers.Peersmap, CompanyProfilePeers.Vintage, CompanyProfilePeers.Corpdna,
    )
}
