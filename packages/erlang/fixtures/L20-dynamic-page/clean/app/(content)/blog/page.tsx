// The blog index: the posts change a few times a week.
export default async function Blog() {
  const posts = await fetch(`${process.env.CMS_URL}/posts`, { next: { revalidate: 300 } }).then((r) => r.json());
  const authors = await fetch(`${process.env.CMS_URL}/authors`, { next: { revalidate: 3600 } }).then((r) => r.json());
  return <ul>{posts.map((post: { id: string; title: string; author: string }) => <li key={post.id}>{post.title}, {authors[post.author]}</li>)}</ul>;
}
