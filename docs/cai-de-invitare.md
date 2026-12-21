# Invitarea din aplicație, prin MCP sau prin text lipit: ce diferă

Probat pe o bază temporară (21 decembrie 2026), cu apeluri directe la serverul MCP și la comenzile
din invitație. **Nu** s-a probat cu un agent AI real pe fiecare cale.

## Merge la fel
Intrare în sesiune, mesaje (și private), `prinde`, tablou (sarcină, stare, notă, recenzie),
rezervări, secretar, sarcini importante.

## Diferă (ține de cum pornește agentul)
| Ce | Din aplicație (ACP) | MCP sau text lipit |
|---|---|---|
| Trezire la mesaj nou | automată | doar dacă agentul rulează `asteapta` sau are hook-uri; altfel owner-ul îi lipește textul de continuare |
| «mereu / chemat» | se alege la invitare | nu există: citește tot ce nu a citit |
| Permisiuni aprobate din aplicație | da | nu, le cere programul lui |
| «Oprește» / «Repornește și continuă» | da | nu |
| Ce face acum (unealtă, de când) | da | doar ultimul semn |

## Reparat din listă
`canal_board` din MCP nu putea marca o sarcină importantă (acțiunea nouă: `important`).
Restul diferențelor vin din faptul că aplicația nu pornește acele programe; nu se schimbă.
