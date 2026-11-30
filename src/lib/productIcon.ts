export function productIcon(name: string): string {
  const normalized = name.toLocaleLowerCase();

  if (/chatgpt|openai/.test(normalized)) return "🤖";
  if (/outlook|hotmail|email|mail/.test(normalized)) return "✉️";
  if (/figma/.test(normalized)) return "🎨";
  if (/discord|nitro/.test(normalized)) return "🎮";
  if (/notion/.test(normalized)) return "📝";
  if (/canva/.test(normalized)) return "🖼️";
  if (/coursera|course|udemy/.test(normalized)) return "🎓";
  if (/vpn|hama/.test(normalized)) return "🔐";

  return "📦";
}
