import parseAddresses from "nodemailer/lib/addressparser";

// This narrows the provider's From to a single unambiguous mailbox for DMARC attribution.
export function resendSenderMailbox(value: unknown) {
  if (typeof value !== "string" || /[\r\n]/.test(value) || value.includes("\0")) return null;
  const addresses = parseAddresses(value);
  const address = addresses.length === 1 ? addresses[0]?.address?.toLowerCase() : null;
  if (!address || !/^[a-z0-9.!#$%&'*+/=?^_{}|~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(address)) return null;
  const domain = address.slice(address.lastIndexOf("@") + 1);
  return { address, domain };
}
