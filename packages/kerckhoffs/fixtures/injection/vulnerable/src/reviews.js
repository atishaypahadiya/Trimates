// Kerckhoffs fixture. Local only, never deployed.
export function renderReviews(list, reviews) {
  list.innerHTML = '';
  for (const review of reviews) {
    list.innerHTML += `<li>${review.text}</li>`;
  }
}
