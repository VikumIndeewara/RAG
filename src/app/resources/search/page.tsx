import type { Metadata } from "next";
import ResourceSearchPage from "./resource-search-page";
import "../../chat.css";

export const metadata: Metadata = {
  title: "Search resources | RagApp",
  description: "Find relevant passages across your RagApp resources.",
};

export default function Page() {
  return <ResourceSearchPage />;
}
