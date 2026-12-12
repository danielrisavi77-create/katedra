# Snimke odgovora web pretrage (Anthropic Messages API, alat `web_search_20250305`)

U okolini nema živog API ključa, pa ove datoteke NISU snimljene s produkcijskog API-ja. Složene su ručno po
dokumentiranom obliku toka (platform.claude.com, "Web search tool", provjereno 2026-12-12): `message_start`,
`server_tool_use` s `input_json_delta`, `web_search_tool_result` s rezultatima (`url`, `title`, `encrypted_content`,
`page_age`) ili s greškom (`web_search_tool_result_error`), `citations_delta` (`web_search_result_location`), zatim
tekst i `message_delta` s `usage.server_tool_use.web_search_requests`.

`intergovernmentalizam.sse`: tema "Intergovernmentalizam i uloga država članica u oblikovanju vanjske i sigurnosne
politike EU". Dvije uspjele pretrage i jedna s greškom (`too_many_requests`, ne naplaćuje se). Rezultati uključuju
blokiranu domenu (Wikipedija) i stranicu s pokušajem ubacivanja uputa u naslovu. Završni JSON modela namjerno sadrži
izmišljenu poveznicu (nema je u rezultatima), ubačenu poveznicu, blokiranu domenu, nepoznatu vrstu, višak polja,
prepravljen naslov i duplikat. Tokeni (38450 ulaz, 1210 izlaz) su procjena za dvije pretrage,
ne mjerenje; prvi živi poziv treba zamijeniti snimkom stvarnog odgovora (bez ključa i bez `encrypted_content`).
