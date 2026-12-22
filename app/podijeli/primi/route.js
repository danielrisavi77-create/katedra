// Pričuva kad service worker ne postoji (prvo dijeljenje prije otvaranja Katedre ili ugašena značajka).
// Tijelo se ne čita i ništa se ne sprema: bez potvrde studenta datoteka ne smije na poslužitelj.
export function POST(request) {
  return new Response(null, { status: 303, headers: { location: new URL('/podijeli?greska=nespremljeno', request.url).href, 'cache-control': 'no-store' } })
}
