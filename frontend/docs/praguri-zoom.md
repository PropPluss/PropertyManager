# Pragurile de zoom ale hărții

| Vedere | Prag | Afișare |
| --- | --- | --- |
| România | `view.scale > scara inițială / 1.8` | Doar limitele județelor. |
| Județ | `view.scale <= scara inițială / 1.8`, până la pragul UAT | UAT-urile județului selectat, cu evidențiere la hover. |
| UAT | După click pe UAT, cât timp `view.scale <= scara la încadrarea UAT-ului × 1.1` | La hover apare numele UAT-ului, fără umbrire. |

O valoare mai mică a lui `view.scale` înseamnă zoom mai apropiat. Scara inițială se măsoară după încadrarea României și fixează limita de zoom-out. Pragul UAT se calculează după încadrarea UAT-ului selectat.
