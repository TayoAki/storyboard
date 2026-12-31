import { BlockList, isIP } from "node:net";

/**
 * Is this a public internet address? Everything that is private, local to the
 * machine or the link, shared, reserved, multicast, for documentation, or an
 * IPv6 spelling of an IPv4 address is refused. IPv6 is an allow-list: only
 * the global unicast block, minus the parts of it that wrap or reserve.
 */
const refused = new BlockList();
const V4: [string, number][] = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.31.196.0", 24], ["192.52.193.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["192.175.48.0", 24],
  ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
];
for (const [net, bits] of V4) refused.addSubnet(net, bits, "ipv4");
// A public-looking address that a cloud answers on inside its own network (Azure's host service).
refused.addAddress("168.63.129.16", "ipv4");

const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
const V6: [string, number][] = [
  ["2001::", 23], // protocol assignments: Teredo, ORCHID and others that carry or stand for another address
  ["2001:db8::", 32], ["2002::", 16] /* 6to4 wraps an IPv4 address */, ["3fff::", 20] /* documentation */, ["2620:4f:8000::", 48],
];
const refusedV6 = new BlockList();
for (const [net, bits] of V6) refusedV6.addSubnet(net, bits, "ipv6");

export function isPublicAddress(address: string): boolean {
  const kind = isIP(address);
  if (kind === 4) return !refused.check(address, "ipv4");
  // A zone ("fe80::1%eth0") only exists on a link.
  if (kind !== 6 || address.includes("%")) return false;
  return globalV6.check(address, "ipv6") && !refusedV6.check(address, "ipv6");
}
