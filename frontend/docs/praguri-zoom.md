# Pragurile de zoom ale hărții

| Vedere | Prag | Afișare |
| --- | --- | --- |
| România | `view.scale > scara inițială / 1.8` | Limitele județelor și numărul de proprietăți pe județ. |
| Județ | `view.scale <= scara inițială / 1.8`, până la pragul UAT | UAT-urile județului curent, cu evidențiere la hover și numărul de proprietăți pe UAT. |
| UAT | După click pe UAT, cât timp `view.scale <= scara la încadrarea UAT-ului × 1.1` | Pinurile proprietăților din UAT-ul selectat. La hover apare numele UAT-ului, fără umbrire. |

O valoare mai mică a lui `view.scale` înseamnă zoom mai apropiat. Scara inițială se măsoară după încadrarea României și fixează limita de zoom-out. Pragul UAT se calculează după încadrarea UAT-ului selectat.
