const palette = [
  "#2563eb",
  "#e76f34",
  "#0d9488",
  "#9454d9",
  "#d14272",
  "#b78b13",
  "#389647",
  "#408da8",
];
const isColor = (value: unknown): value is string =>
  typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);

export function calendarSourceColors(
  sources: readonly { id: bigint; color: string }[],
  overrides: Readonly<Record<string, string>> = {},
) {
  // Subscription order can change during sync. Break ties by source identity.
  const ordered = [...sources].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
  const colors = new Map<bigint, string>();
  function fillAutomatic() {
    const used = new Set(colors.values());
    let index = 0;
    for (const { id } of ordered) {
      if (colors.has(id)) continue;
      let next: string;
      do {
        next =
          palette[index] ??
          "#" + ((index * 0x9e3779) & 0xffffff).toString(16).padStart(6, "0");
        index++;
      } while (used.has(next));
      colors.set(id, next);
      used.add(next);
    }
  }
  const providerColors = new Set<string>();
  for (const { id, color } of ordered) {
    if (!isColor(color) || providerColors.has(color.toLowerCase())) continue;
    colors.set(id, color.toLowerCase());
    providerColors.add(color.toLowerCase());
  }
  fillAutomatic();
  // Establish automatic colors first so customizing one calendar leaves its
  // neighbors alone unless the chosen color actually conflicts with theirs.
  const customColors = new Set<string>();
  for (const { id } of ordered) {
    const custom = overrides?.[String(id)];
    if (!isColor(custom)) continue;
    colors.set(id, custom.toLowerCase());
    customColors.add(custom.toLowerCase());
  }
  for (const [id, color] of colors) {
    if (customColors.has(color) && !isColor(overrides?.[String(id)]))
      colors.delete(id);
  }
  if (colors.size < ordered.length) fillAutomatic();
  return colors;
}

// Keep the event's original color on the leading edge in every view. Give
// explicitly colored all-day events a solid band with readable text.
export function eventStyle({
  color,
  allDay,
  customColor,
}: {
  color: string;
  allDay: boolean;
  customColor?: boolean;
}) {
  if (!allDay || !customColor || !isColor(color)) {
    return {
      borderInlineStartColor: color,
      backgroundColor: color + (customColor ? "40" : "27"),
    };
  }
  const linear = (offset: number) => {
    const c = parseInt(color.slice(offset, offset + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const luminance =
    0.2126 * linear(1) + 0.7152 * linear(3) + 0.0722 * linear(5);
  return {
    borderInlineStartColor: color,
    backgroundColor: color,
    color: luminance > 0.179 ? "#000" : "#fff",
  };
}
