import Link from "next/link";
import { ArrowRight, Compass } from "lucide-react";
import { fetchPathTest } from "@/lib/path-test";

/** Points explorers to the path test; renders nothing while there is no test. */
export default async function FindYourPathPromo({ variant }: { variant: "banner" | "section" }) {
  if (!(await fetchPathTest())) return null;
  if (variant === "banner") {
    return (
      <Link
        href="/find-your-path"
        className="group flex flex-col sm:flex-row items-center justify-between gap-4 mb-12 p-6 rounded-3xl bg-blue-900 text-white hover:bg-blue-950 transition-colors"
      >
        <span className="flex items-center gap-3 font-black text-lg text-center sm:text-left">
          <Compass className="text-orange-500 shrink-0" size={28} />
          Not sure which path is yours? Take our 3-minute test
        </span>
        <span className="inline-flex items-center gap-2 bg-orange-600 px-6 py-3 rounded-2xl font-black text-sm uppercase tracking-widest group-hover:bg-orange-500">
          Find your path <ArrowRight size={16} />
        </span>
      </Link>
    );
  }
  return (
    <section className="py-20 bg-orange-50">
      <div className="container mx-auto px-6 flex flex-col md:flex-row items-center justify-between gap-8">
        <div className="max-w-xl text-center md:text-left">
          <h3 className="text-3xl md:text-4xl font-black text-blue-900 uppercase tracking-tight mb-3">
            Not sure which path is yours?
          </h3>
          <p className="text-slate-600 font-medium">
            Take our 3-minute test. Answer a few questions about what you enjoy and we&apos;ll suggest the MSP paths
            that fit you best. You&apos;re still free to apply for any role you like.
          </p>
        </div>
        <Link
          href="/find-your-path"
          className="whitespace-nowrap inline-flex items-center gap-2 bg-orange-600 text-white px-10 py-5 rounded-2xl font-black hover:bg-blue-900 transition-colors shadow-xl shadow-orange-600/20"
        >
          <Compass size={20} /> Find your path
        </Link>
      </div>
    </section>
  );
}
