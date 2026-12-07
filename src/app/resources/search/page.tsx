import type { Metadata } from "next";
import ResourceSearchPage from "./resource-search-page";
import "../../chat.css";

export const metadata: Metadata = {
  title: "Search resources | SOR Study Assistant",
  description: "Find relevant passages across your SOR Study Assistant resources.",
};

export default function Page() {
  return <ResourceSearchPage />;
}
