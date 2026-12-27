/** People can change what they added, and the admin can change everything. The Worker and the app both ask this. */
export const mayEdit = (person: { id: string; isAdmin: boolean }, thing: { ownerId: string }) =>
  person.isAdmin || thing.ownerId === person.id
