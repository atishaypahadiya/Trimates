import { plans } from '@/lib/plans';

export default function Pricing() {
  return <ul>{plans.map((plan) => <li key={plan.name}>{plan.name}: {plan.price}</li>)}</ul>;
}
