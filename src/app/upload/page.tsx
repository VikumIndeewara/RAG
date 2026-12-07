import type { Metadata } from "next";
import UploadPage from "./upload-page";

export const metadata: Metadata = {
  title: "Upload files | SOR Study Assistant",
  description: "Upload a PDF to your SOR Study Assistant knowledge base.",
};

export default function Page() {
  return <UploadPage />;
}
