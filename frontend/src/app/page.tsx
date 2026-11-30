import Image from "next/image";
import { Award, ShieldCheck, Users } from "lucide-react";
import { stats } from "@/data/site";
import ContactList from "@/components/ContactList";
import UpcomingEvents from "@/components/events/UpcomingEvents";
import ContactForm from "@/components/ContactForm";
import ExploreButton from "@/components/ExploreButton";
import SocialIcons from "@/components/SocialIcons";
import FindYourPathPromo from "@/components/path-test/FindYourPathPromo";

const highlights = [
  { label: "Dynamic Community", Icon: Users },
  { label: "Skill Development", Icon: Award },
  { label: "Career Mentorship", Icon: ShieldCheck },
];

export default function HomePage() {
  return (
    <>
      {/* Hero */}
      <section className="keep-dark relative min-h-[90vh] flex items-center text-white overflow-hidden">
        {/* The hero is the LCP element. As a CSS background it was discovered late,
            never prioritised and always full size; next/image fixes all three. */}
        <Image
          src="/images/hero-bg.jpeg"
          alt=""
          fill
          priority
          sizes="100vw"
          quality={70}
          className="object-cover object-center"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-blue-900 via-blue-900/80 to-transparent" />
        <div className="relative container mx-auto px-6 z-10">
          <div className="max-w-3xl">
            <h1 className="text-5xl md:text-7xl font-black mb-6 leading-tight">
              MSP TECH CLUB <br />
              <span className="text-orange-500">SEASON 27</span>
            </h1>
            <p className="text-xl md:text-2xl text-slate-200 mb-8 font-light leading-relaxed">
              We don&apos;t just teach technology; we build the next generation of leaders and
              innovators at Capital University.
            </p>
            <div className="flex flex-col sm:flex-row gap-4">
              <ExploreButton />
            </div>
          </div>
        </div>
      </section>

      {/* Stats */}
      <section className="py-12 bg-blue-900 border-y border-blue-800">
        <div className="container mx-auto px-6 grid grid-cols-2 md:grid-cols-4 gap-8 text-center text-white">
          {stats.map((s) => (
            <div key={s.label}>
              <div className="text-3xl font-black text-orange-500 mb-1">{s.value}</div>
              <div className="text-xs uppercase tracking-widest opacity-60">{s.label}</div>
            </div>
          ))}
        </div>
      </section>

      {/* About */}
      <section id="about" className="py-24 bg-white overflow-hidden">
        <div className="container mx-auto px-6">
          <div className="flex flex-col lg:flex-row items-center gap-16">
            <div className="lg:w-1/2 relative">
              <div className="absolute -top-10 -left-10 w-40 h-40 bg-orange-100 rounded-full mix-blend-multiply filter blur-xl opacity-70" />
              <div className="absolute -bottom-10 -right-10 w-40 h-40 bg-blue-100 rounded-full mix-blend-multiply filter blur-xl opacity-70" />
              <Image
                src="/images/about.jpeg"
                alt="MSP Collaboration"
                width={1536}
                height={1024}
                sizes="(min-width: 1024px) 50vw, 100vw"
                className="relative rounded-[2.5rem] shadow-2xl border-8 border-white hover:scale-105 transition-transform duration-500"
              />
            </div>
            <div className="lg:w-1/2 space-y-8">
              <div className="inline-block px-4 py-1 bg-blue-50 text-blue-900 rounded-lg text-xs font-black uppercase tracking-widest">
                About the Club
              </div>
              <h2 className="text-4xl md:text-5xl font-black text-blue-900 tracking-tight">
                EMPOWERING STUDENTS SINCE DAY ONE.
              </h2>
              <div className="space-y-4 text-slate-600 leading-relaxed text-lg">
                <p>
                  MSP Tech Club is a premier student community at Capital University. We are a part
                  of the global Microsoft Student Partners program, dedicated to bridging the gap
                  between academic theory and industry reality.
                </p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-6">
                  {highlights.map(({ label, Icon }) => (
                    <div key={label} className="flex items-start gap-3">
                      <div className="p-2 bg-orange-50 rounded-lg text-orange-600">
                        <Icon size={20} />
                      </div>
                      <span className="font-bold text-sm text-slate-800">{label}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* "Find your path" test, when there is one */}
      <FindYourPathPromo variant="section" />

      {/* Events: countdown + next events */}
      <UpcomingEvents />

      {/* Contact */}
      <section id="contact" className="py-24 bg-white">
        <div className="container mx-auto px-6">
          <div className="max-w-5xl mx-auto bg-blue-50 rounded-[3rem] overflow-hidden shadow-2xl border-2 border-slate-200 flex flex-col md:flex-row">
            <div className="md:w-1/3 bg-blue-900 p-12 text-white flex flex-col justify-between">
              <div>
                <h3 className="text-3xl font-black mb-8 uppercase tracking-tighter">
                  Get In Touch
                </h3>
                <ContactList compactEmail />
              </div>
              <div className="flex gap-4 mt-12">
                <SocialIcons className="p-3 bg-white/10 rounded-xl hover:bg-orange-600 transition-all" />
              </div>
            </div>
            <div className="md:w-2/3 p-12 bg-white">
              <ContactForm />
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
