# Do not publish — mermaid replacements for three diagrams if site supports mermaid

```mermaid
flowchart LR
  subgraph Live
    A[adsb.fi / adsb.lol, Open-Meteo, NEXRAD, WMATA, ART, Fairfax, tide, river, civic counts] --> B[adapters, one per feed]
    B --> C[store]
    C --> D[SQLite history, some feeds excluded]
    C --> E[Server-Sent Events]
  end
  subgraph Offline
    F[DC 3D buildings, OSM, Overture, LiDAR, GTFS] --> G[bake on GitHub Actions]
    G --> H[audit]
    H --> I[release tar pinned by sha256]
  end
  E --> J[browser WebGL city]
  I --> J
```

```mermaid
flowchart TD
  R[Standard Routes: ordered circuits per line] --> P[place circuits on baked line]
  N[Track Circuits: neighbor graph] --> P
  S[Stations: names] --> P
  M[baked metrorail.json, six lines] --> P
  T[Train Positions every 12 s] --> X[train = circuit + line]
  P --> X
  X --> Y[position on the map]
```

```mermaid
flowchart TD
  S[pinned inputs in sources.env] --> W[dc-bake workflow]
  B[published pack in tiles.env] --> BL[audit baseline before.json]
  W --> K[bake]
  K --> AU[audit.py --against before.json]
  BL --> AU
  AU -->|pass| T[tar + report artifacts]
  AU -->|fail| Z[stop, nothing published]
  T --> RL[dc-release]
  RL --> PIN[pin new file in tiles.env via reviewed PR]
```
