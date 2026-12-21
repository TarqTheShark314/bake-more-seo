import { ShareFrame } from "@/components/share-frame";

export default function ShareLayout({ children }: { children: React.ReactNode }) {
  return <ShareFrame>{children}</ShareFrame>;
}
