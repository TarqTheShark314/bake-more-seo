export type ApplePage = {
  path: string;
  title: string;
  h2a: string;
  h2b: string;
  body: string;
};

export const APPLE_PIE_PAA = [
  "How long do you bake apple pie?",
  "What apples are best for apple pie?",
  "How do you keep apple pie from getting soggy?",
  "Can you freeze apple pie?",
];

const APPLE_PIE_ROWS: Array<[path: string, title: string, h2a: string, h2b: string, body: string]> = [
  ["apple-pie-recipe", "Apple Pie Recipe", "Pie crust", "Apple filling", "Warm apples bake in a flaky crust until the filling sets and the top turns gold. Bakers rest the dough so the crust stays tender and the slices hold. A pinch of spice keeps the fruit bright without turning the pie too sweet."],
  ["best-apple-pie", "Best Apple Pie", "Pie crust", "Baking time", "The best apple pie uses firm apples and a hot oven. Bake until the crust is deep gold and the filling bubbles at the edge. Cool the pie before you slice so the juices thicken."],
  ["apple-pie-filling", "Apple Pie Filling", "Apple filling", "Pie spice", "Cook the apple filling on the stove before it goes into the crust. Sugar and spice coat the fruit. The filling should be thick enough to sit on a spoon."],
  ["dutch-apple-pie", "Dutch Apple Pie", "Pie crust", "Crumb topping", "Dutch apple pie swaps a full top crust for a crumb topping. Butter and sugar bake into a crisp layer. The apples underneath stay soft and the base crust holds the juice."],
  ["apple-pie-spice", "Apple Pie Spice", "Pie spice", "Apple filling", "Apple pie spice is a blend of cinnamon nutmeg and allspice. Use a light hand so the apples still taste like apples. Stir the spice into the filling and not into the crust."],
  ["how-to-make-apple-pie", "How to Make Apple Pie", "Pie crust", "Baking time", "Make the crust first and chill it. Toss the apples with sugar and spice. Bake the pie on a lower rack until the filling is bubbling and the crust is firm."],
  ["apple-pie-crust", "Apple Pie Crust", "Pie crust", "Butter crust", "A butter crust needs cold fat and a quick mix. Add water a spoon at a time until the dough just holds. Roll it out and keep the edge even so the pie bakes flat."],
  ["easy-apple-pie", "Easy Apple Pie", "Apple filling", "Baking time", "An easy apple pie starts with a ready crust and sliced apples. Mix the filling in one bowl. Bake until the top is gold and a knife slides into the fruit."],
  ["apple-pie-bars", "Apple Pie Bars", "Pie crust", "Shortbread base", "Apple pie bars use a shortbread base instead of a round pan. Press the crust into the tin. Spread the apples on top and bake until the edges are crisp."],
  ["apple-pie-vs-pecan-pie", "Apple Pie vs Pecan Pie", "Apple filling", "Pecan pie", "Apple pie and pecan pie bake in the same dish but the filling is not the same. Apples need spice and a thick juice. Pecans need a sweet custard that sets as it cools."],
];

export const APPLE_PIE_PAGES: ApplePage[] = APPLE_PIE_ROWS.map(([path, title, h2a, h2b, body]) => ({ path, title, h2a, h2b, body }));

export function swapApplePie(text: string, keyword: string): string {
  const phrase = keyword.trim().replace(/\s+/g, " ");
  if (phrase.toLowerCase() === "apple pie") return text;
  const lower = phrase.toLowerCase();
  const titled = lower.replace(/(^|\s)([a-z])/g, (_match, lead: string, letter: string) => `${lead}${letter.toUpperCase()}`);
  return text.replace(/apple pie/gi, (match) => (/^[A-Z]/.test(match) ? titled : lower));
}
