// Ready-made requests that an assistant can offer as shortcuts. They only say what a person could type themselves, so they give
// nobody more rights: the bill, the yes and every rule stay where they are, in the tools.
interface Prompt {
  name: string;
  title: string;
  description: string;
  arguments: { name: string; description: string; required: boolean }[];
  text: (args: Record<string, string>) => string;
}

export const PROMPTS: Prompt[] = [
  {
    name: "find_food",
    title: "Find me something to eat",
    description: "A dish that fits a craving, and your diet, allergies and budget",
    arguments: [
      { name: "craving", description: "What you feel like, for example 'something spicy'", required: true },
      { name: "max_price", description: "The most it may cost, in rupees", required: false },
    ],
    text: ({ craving, max_price }) =>
      `Find me ${craving} on Twiggy${max_price ? `, for at most ₹${max_price}` : ""}. Show me the best option with its price and delivery time, then the bill. Order only after I say yes.`,
  },
  {
    name: "order_my_usual",
    title: "Order my usual",
    description: "The dish you order most, with the bill first",
    arguments: [],
    text: () =>
      "Look up my usual on Twiggy and put it in the cart. Show me the bill, and order only after I say yes. If it isn't available, offer me the closest dish.",
  },
  {
    name: "where_is_my_food",
    title: "Where is my food?",
    description: "The status of your latest order, and where the rider is",
    arguments: [],
    text: () => "Where is my latest Twiggy order, and when does it arrive?",
  },
];
