// Removes things that look like secrets before a plan leaves the machine.
const PATTERNS: Array<[RegExp, string]> = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[redacted private key]"],
  [/\b(sk|pk|rk)_(live|test)_[A-Za-z0-9]{10,}\b/g, "[redacted stripe key]"],
  [/\bsk-ant-[A-Za-z0-9_-]{20,}\b/g, "[redacted anthropic key]"],
  [/\bsk-(proj-)?[A-Za-z0-9_-]{20,}\b/g, "[redacted openai key]"],
  [/\bgh[pousr]_[A-Za-z0-9]{30,}\b/g, "[redacted github token]"],
  [/\bgithub_pat_[A-Za-z0-9_]{30,}\b/g, "[redacted github token]"],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}\b/g, "[redacted slack token]"],
  [/\bAKIA[0-9A-Z]{16}\b/g, "[redacted aws key]"],
  [/\bAIza[0-9A-Za-z_-]{35}\b/g, "[redacted google key]"],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, "[redacted jwt]"],
  [/\b(postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^\s:@/]+:[^\s@/]+@/g, "$1://[redacted]@"],
];

const ASSIGNMENT = /\b([A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|API_KEY|PRIVATE_KEY)[A-Z0-9_]*)\s*([=:])\s*(["']?)([^\s"']{8,})\3/g;

export function redact(text: string): { text: string; count: number } {
  let count = 0;
  let out = text;
  for (const [pattern, replacement] of PATTERNS) {
    out = out.replace(pattern, (...args) => {
      count++;
      return replacement.replace("$1", String(args[1] ?? ""));
    });
  }
  out = out.replace(ASSIGNMENT, (_m, name, sep, quote) => {
    count++;
    return `${name}${sep}${quote}[redacted]${quote}`;
  });
  return { text: out, count };
}
