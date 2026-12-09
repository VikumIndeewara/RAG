import Image from "next/image";

export function BrandLogo() {
  return <span className="brand-logo-crop" aria-hidden="true"><Image src="/on.png" alt="" width={72} height={72} className="brand-logo-image" priority /></span>;
}
