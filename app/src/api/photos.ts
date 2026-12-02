import { apiClient, getServerUrl } from './client';
import type { Person, PersonPhoto } from '../types/models';

export type PeopleView = 'main' | 'more' | 'hidden';

export interface PeopleCounts {
  main: number;
  more: number;
  hidden: number;
}

/** main: named, frequent or you. more: seen once (strangers). hidden: hidden by the family. */
export async function getPeople(
  view: PeopleView = 'main',
): Promise<{ people: Person[]; counts: PeopleCounts }> {
  const res = await apiClient.get('/photos/people', { params: { view } });
  return res.data;
}

/** Unnamed people seen often: "Who is this?" */
export async function getPeopleSuggestions(): Promise<{ people: Person[] }> {
  const res = await apiClient.get('/photos/people/suggestions');
  return res.data;
}

export async function getPerson(
  personId: number,
): Promise<{ person: Person; photos: PersonPhoto[] }> {
  const res = await apiClient.get(`/photos/people/${personId}`);
  return res.data;
}

export async function updatePerson(
  personId: number,
  patch: { name?: string | null; hidden?: boolean; isMe?: boolean },
): Promise<{ person: Person }> {
  const res = await apiClient.patch(`/photos/people/${personId}`, patch);
  return res.data;
}

/** "Same person": every photo of `personId` moves to `intoId`. */
export async function mergePeople(personId: number, intoId: number): Promise<{ person: Person }> {
  const res = await apiClient.post(`/photos/people/${personId}/merge`, { into: intoId });
  return res.data;
}

/** "Not this person": takes one face out of its group. */
export async function removeFaceFromPerson(faceId: number): Promise<void> {
  await apiClient.delete(`/photos/faces/${faceId}/person`);
}

/** Admin: face-scan every photo that was never scanned. */
export async function rescanFaces(): Promise<{ queued: number }> {
  const res = await apiClient.post('/photos/rescan');
  return res.data;
}

export function faceCropUrl(faceId: number): string {
  return `${getServerUrl()}/photos/faces/${faceId}/crop`;
}
