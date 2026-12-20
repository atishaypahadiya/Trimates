// Kerckhoffs fixture. Local only, never deployed.
export function next(router, form) {
  sessionStorage.setItem('signup-phone', form.phone); router.push('/welcome');
}
