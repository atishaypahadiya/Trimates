// Kerckhoffs fixture. Local only, never deployed, never installed.
import { saveListing } from './actions';

export default async function EditListing({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const save = saveListing.bind(null, id);
  return (
    <form action={save}>
      <input name="title" />
      <input name="priceCents" type="number" />
      <button type="submit">Save</button>
    </form>
  );
}
