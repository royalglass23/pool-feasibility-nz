# PoolReady wind zone source review

Checked 7 December 2026 NZDT. Auckland Council’s Wind Area service can return a mapped wind zone for an Auckland property. The exact service does not state a reuse licence, and Council’s GeoMaps terms require prior written consent for substantial copying or republication. Automated inclusion in customer reports remains unconfirmed. BRANZ offers a manual lookup and a public map tile layer. Its published terms do not authorise PoolReady’s proposed automated commercial reporting.

## Auckland Council

[Wind Area layer 9](https://mapspublic.aucklandcouncil.govt.nz/arcgis/rest/services/LiveMaps/DevelopmentRestrictions/MapServer/9) is a public polygon layer in the Development Restrictions MapServer. It supports spatial queries in JSON, GeoJSON, and PBF. Its coordinate system is NZTM2000 (EPSG:2193). The query accepts WGS84 inputs using `inSR=4326`. The [Council Wind Zones web map](https://mapspublic.aklc.govt.nz/portal/sharing/rest/content/items/3ac130730626463b87a035a5323d359b/data?f=pjson) points to the same Development Restrictions service. The [Climate Impact map item](https://mapspublic.aklc.govt.nz/portal/sharing/rest/content/items/8b2004a8426b4ea7ae3fc592dc95928d?f=pjson) also identifies its Wind Area layer as coming from Development Restrictions.

Live [query endpoint](https://mapspublic.aucklandcouncil.govt.nz/arcgis/rest/services/LiveMaps/DevelopmentRestrictions/MapServer/9/query) checks requested attributes only. They sent coordinates for public landmarks and requested no geometry in the response.

| Test location                | Longitude, latitude | Returned result                   |
| ---------------------------- | ------------------- | --------------------------------- |
| Auckland Town Hall           | `174.7639,-36.8522` | `L`, Current, Valid and Public    |
| Auckland War Memorial Museum | `174.7779,-36.8605` | `L`, Current, Valid and Public    |
| Waiheke Museum vicinity      | `175.0798,-36.8034` | `H`, Current, Valid and Public    |
| Piha surf club vicinity      | `174.4678,-36.9534` | Zero features at the tested point |
| Hamilton Gardens vicinity    | `175.3067,-37.8051` | Zero features at the tested point |

A small test envelope around Town Hall also returned `L` when filtered to `RECORDSTATUS='Current' AND VALIDATIONSTATE=3`. The returned records had no `SOURCEDATE`. These checks establish that lookup works, with a possible empty result. They do not establish regional completeness or site-specific design suitability.

The layer’s coded field distinguishes `L` (Low, 32 m/s), `M` (Medium, 37 m/s), `H` (High, 44 m/s), `VH` (Very High, 50 m/s), `EH` (Extra High, 55 m/s), `SED` (Specific engineering design), and `U` (Unknown or unassessed). The map renderer gives `VH` and `EH` the same Very High label, so use the field domain for report labels. [Council layer metadata](https://mapspublic.aucklandcouncil.govt.nz/arcgis/rest/services/LiveMaps/DevelopmentRestrictions/MapServer/9?f=pjson)

The [exact Council portal item](https://mapspublic.aklc.govt.nz/portal/sharing/rest/content/items/3c45f933ea0e454bad017f8d72b5a1e7?f=pjson) is public and reports `licenseInfo: null`. The [service’s own item information](https://mapspublic.aucklandcouncil.govt.nz/arcgis/rest/services/LiveMaps/DevelopmentRestrictions/MapServer/info/iteminfo?f=pjson) gives a blank `licenseInfo`. Searches for Wind Area, Wind Zones, and Development Restrictions in the Council ArcGIS Online organisation `n4yPwebTjJCmXB6W` found zero exact-title results. The [GeoMaps terms](https://geomapspublic.aucklandcouncil.govt.nz/viewer/disclaimer/Disclaimer.html) permit personal and business use and require written consent for substantial copying or republication. They do not explicitly address repeated per-property reporting. This service cannot inherit the licence of another Council layer. See the repository’s [layer reuse review](map-layer-report-reuse-research.md).

## BRANZ

The [BRANZ Site Conditions Map](https://www.branz.co.nz/site-conditions) provides indicative wind zones nationwide and recommends more reliable Council or site-specific information for detailed design. BRANZ’s publicly readable [production web map](https://www.arcgis.com/sharing/rest/content/items/b865b699541f489dbb666e765a2c98eb/data?f=pjson) references the [BRANZ Wind Zones item](https://www.arcgis.com/sharing/rest/content/items/b88ab44def3741a8818ed611a6d854ed?f=pjson). The [service metadata](https://tiles.arcgis.com/tiles/vkPf8weODt71Prmb/arcgis/rest/services/Wind_Zones/VectorTileServer?f=pjson) advertises `TilesOnly,Tilemap`. No public BRANZ feature query or supported property API was verified.

The Wind Zones item expressly refers to BRANZ’s website terms. The published terms dated 8 May 2025 restrict commercial use without authorisation (clause 3.1(b)), prohibit automated scraping or data mining (clause 3.1(j)), and license tool use for personal or internal business purposes (clause 7.1(a)). PoolReady would need separate terms that expressly cover programmatic use and customer report output. [BRANZ website terms](https://d39d3mj7qio96p.cloudfront.net/media/documents/Terms_of_Use_and_Privacy_Policy_2025_May.pdf)

## Report decision

The requester chose to include one mapped category for the proposed pool location in each new report, with Auckland Council GeoMaps credited and the GeoMaps terms linked. The Council has not confirmed a layer-specific licence for this use. This decision relies on the general terms permitting business use and limits the output to the category and its attribution. It does not authorise bulk extracts, publishing the source polygons, or labelling the layer CC BY.

Query for current, valid and public records that intersect the proposed pool footprint. Show a single mapped category when the result is unambiguous. Retain the manual verification check for missing, unknown or mixed results. Save the retrieval date and present the result as indicative and outside the feasibility score.
