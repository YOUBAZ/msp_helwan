import type { Metadata } from "next";
import Link from "next/link";
import { Compass } from "lucide-react";
import FindYourPath from "@/components/path-test/FindYourPath";
import { fetchPathTest } from "@/lib/path-test";

export const metadata: Metadata = {
  title: "Find your path",
  description: "Not sure which MSP committee fits you? Take our 3-minute test.",
};

export default async function FindYourPathPage() {
  const test = await fetchPathTest();
  return (
    <section className="py-20 bg-slate-50 min-h-[80vh]">
      <div className="container mx-auto px-4 max-w-2xl">
        <div className="bg-white p-8 md:p-12 rounded-[3rem] shadow-2xl border border-slate-200">
          {test ? (
            <FindYourPath test={test} />
          ) : (
            <div className="text-center space-y-6">
              <div className="mx-auto w-20 h-20 rounded-3xl bg-slate-100 text-blue-900 flex items-center justify-center">
                <Compass size={40} />
              </div>
              <h1 className="text-4xl font-black text-blue-900 tracking-tight">Find your path</h1>
              <p className="text-lg text-slate-600">The path test is coming soon.</p>
              <Link
                href="/committees"
                className="inline-block bg-blue-900 text-white px-8 py-4 rounded-2xl font-black hover:bg-orange-600 transition-colors"
              >
                Explore our committees
              </Link>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
