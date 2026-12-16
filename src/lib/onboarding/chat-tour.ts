/** The first-visit guided tour of the chat page. Safe to import in client components. */
import type { TourStep } from "@/components/guided-tour";

export const CHAT_TOUR_STEPS: TourStep[] = [
  {
    target: "composer",
    title: "Ask about your notes",
    body: "Type a question here and send it. Answers come from your uploaded resources, with sources you can open and check.",
    placement: "top",
  },
  {
    target: "attach",
    title: "Attach a file to this chat",
    body: "Add a PDF or image (under 5 MB) to use in this conversation only. It isn't added to your resources.",
    placement: "top",
  },
  {
    target: "my-resources",
    title: "Upload your notes",
    body: "Open My resources to upload PDFs to your knowledge base and manage your files. Handwritten notes aren't supported.",
    placement: "right",
    fallback: {
      target: "menu",
      body: "Open the menu and choose My resources to upload PDFs to your knowledge base and manage your files. Handwritten notes aren't supported.",
    },
  },
  {
    target: "search-resources",
    title: "Search your resources",
    body: "Find exact passages across all your documents without starting a chat.",
    placement: "bottom",
  },
  {
    target: "history",
    title: "Pick up where you left off",
    body: "Your conversations are saved here. Open one to continue it, or remove it with the × next to it.",
    placement: "right",
    fallback: {
      target: "menu",
      body: "Your saved conversations are in the menu. Open one to continue it.",
    },
  },
];

// Browser cache of "this user has finished the tour", so returning users skip the status request.
const cacheKey = (userId: string) => `ragapp:tour-completed:${userId}`;

export function isTourCachedComplete(userId: string): boolean {
  try { return window.localStorage.getItem(cacheKey(userId)) === "1"; } catch { return false; }
}

export function setTourCachedComplete(userId: string, completed: boolean) {
  try {
    if (completed) window.localStorage.setItem(cacheKey(userId), "1");
    else window.localStorage.removeItem(cacheKey(userId));
  } catch { /* storage unavailable: the server still has the answer */ }
}
