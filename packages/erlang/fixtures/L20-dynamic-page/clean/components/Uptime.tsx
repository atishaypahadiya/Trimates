// Last month's uptime, which the monitor publishes once an hour.
export async function Uptime() {
  const uptime = await fetch(`${process.env.MONITOR_URL}/uptime`, { next: { revalidate: 3600 } }).then((r) => r.json());
  return <p>{uptime.percent}% over 30 days</p>;
}
