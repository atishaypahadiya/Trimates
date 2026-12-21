// Kerckhoffs fixture. Local only, never deployed.
export function renderReviews(list, reviews) {
  list.innerHTML = '';
  for (const review of reviews) {
    const li = document.createElement('li'); li.textContent = review.text; list.append(li);
  }
}
