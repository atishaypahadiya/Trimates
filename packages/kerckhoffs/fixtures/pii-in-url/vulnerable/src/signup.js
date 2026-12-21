// Kerckhoffs fixture. Local only, never deployed.
export function next(router, form) {
  router.push('/welcome?phone=' + form.phone);
}
