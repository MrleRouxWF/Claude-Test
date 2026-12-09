// Finding a place that isn't around the phone, e.g. for a beer logged the
// next day: by name on the map (Photon's search), or the places near a UK
// postcode (postcodes.io, then the usual nearby lookup there). Asked only on
// a tap, never as you type.
import { sharedPlacesNear } from './sync';
import type { Log, Venue } from './types';
import {
  asPostcode,
  fetchOsmPlaces,
  findPostcode,
  loadPlaceMemory,
  mergePlaces,
  NoPlacesError,
  placeCandidates,
  placesNear,
  rankCandidates,
  rememberPlaces,
  savePlaceMemory,
  searchPlacesByName,
  SourceFailure,
  type Candidate,
  type OsmPlace,
  type PostcodeSpot,
  type Position,
} from './venues';

export interface PlaceSearchResult {
  /** what the list is, e.g. "Near LS6 3HE" */
  heading: string;
  candidates: Candidate[];
  /** said above the list, e.g. that the map services didn't answer */
  note: string | null;
}

/** A search that found nothing to show. The message is for people. */
export class PlaceSearchError extends Error {}

interface Context {
  /** where the phone is, if known: nearer places first for a search by name */
  phone: Position | null;
  venues: Venue[];
  logs: Log[];
}

function why(e: unknown): string {
  if (e instanceof NoPlacesError) return e.reasons.join(' · ');
  if (e instanceof SourceFailure) return e.message;
  return 'no signal?';
}

export async function searchPlaces(query: string, ctx: Context, signal?: AbortSignal): Promise<PlaceSearchResult> {
  const postcode = asPostcode(query);
  if (postcode) return nearPostcode(postcode, ctx, signal);

  const text = query.trim();
  let places: OsmPlace[];
  try {
    places = await searchPlacesByName(text, ctx.phone, signal);
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new PlaceSearchError(`Couldn’t search the map (${why(e)}). Try again in a minute, or add it as somewhere not listed.`);
  }
  if (!places.length) {
    throw new PlaceSearchError(`Nothing on the map called “${text}”. Try fewer words or add the town, or add it as somewhere not listed.`);
  }
  return { heading: `On the map: “${text}”`, candidates: placeCandidates(places, ctx.venues, ctx.phone), note: null };
}

async function nearPostcode(postcode: string, ctx: Context, signal?: AbortSignal): Promise<PlaceSearchResult> {
  let spot: PostcodeSpot | null;
  try {
    spot = await findPostcode(postcode, signal);
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new PlaceSearchError(`Couldn’t look up ${postcode} (${why(e)}). Try again in a minute, or search for the place’s name.`);
  }
  if (!spot) throw new PlaceSearchError(`${postcode} isn’t a postcode in use. Check it, or search for the place’s name.`);

  // A postcode covers a few houses to a street or two: look a little wider
  // than around a phone (searchRadius makes this 400 m).
  const at: Position = { lat: spot.lat, lng: spot.lng, accuracy: 300 };
  let places: OsmPlace[];
  let note: string | null = null;
  try {
    places = await fetchOsmPlaces(at, signal);
    savePlaceMemory(rememberPlaces(loadPlaceMemory(), places, Date.now()));
  } catch (e) {
    if (signal?.aborted) throw e;
    places = mergePlaces(placesNear(loadPlaceMemory(), at, Date.now()), await sharedPlacesNear(at, signal));
    note = `The map services didn’t answer (${why(e)}), so this is only places found near there before.`;
  }
  // userId '' so nothing counts as "where you last logged": that's about the phone
  const candidates = rankCandidates({ position: at, osm: places, venues: ctx.venues, logs: ctx.logs, userId: '' }).candidates;
  if (!candidates.length) {
    throw new PlaceSearchError(
      note
        ? `The map services didn’t answer, and nobody has found places near ${spot.postcode} before. Try again in a minute, or search for the place’s name.`
        : `No pubs, bars or shops found near ${spot.postcode}. Search for the place’s name instead, or add it as somewhere not listed.`,
    );
  }
  return { heading: `Near ${spot.postcode}`, candidates, note };
}
