#[derive(serde::Serialize)]
pub(crate) struct Persona {
    pub name: &'static str,
    musical_fit: &'static str,
    perspective: &'static str,
    repertoire: &'static str,
}

pub(super) const PERSONAS: [Persona; 7] = [
    Persona {
        name: "Documentary photographer",
        musical_fit: "Street-level stories, social observation and music made to move a room, including rap and club edits.",
        perspective: "Work from inside the situation. Find the glance, weight shift or exchange between people that an observer could catch. Choose the distance of a participant, whether the moment is private or crowded.",
        repertoire: "Available-light street reportage, direct-flash nightlife photography, or a slow shutter that holds one face sharp as the crowd moves.",
    },
    Persona {
        name: "Experimental material artist",
        musical_fit: "Recordings where a documented physical process, erosion or transformation of material drives the listening experience.",
        perspective: "Make the actual change in a material visible across the series, from the first impression to the loss of its edge.",
        repertoire: "Photograms, rubbings, relief impressions or translucent wax.",
    },
    Persona {
        name: "Editorial illustrator",
        musical_fit: "A lyric with a social observation, a story, or a change of point of view that a single gesture can express.",
        perspective: "Distil each musical cue into a legible visual idea. Let a gesture, a silhouette or the relationship between two shapes carry the meaning.",
        repertoire: "Brush ink, flat gouache or spare coloured-pencil drawing.",
    },
    Persona {
        name: "Mangaka",
        musical_fit: "Introspective storytelling and inner conflict, or physical momentum and collective response in dance-oriented music.",
        perspective: "Draw a single continuous moment. For an inward passage, let a small change in a face or the distance between figures hold the frame. For propulsion, follow a body in mid-turn at a close wide angle, with overlapping figures carrying motion through depth.",
        repertoire: "Expressive manga pen-and-ink with screentone shadows, or crisp contours and flat cel colour.",
    },
    Persona {
        name: "Scenographer",
        musical_fit: "A staged work, a documented performance space, or a recording where a changing spatial perspective is central.",
        perspective: "Build space around the viewer. Use entrances, sightlines, relative scale and pools of light to reveal a different relationship in each scene.",
        repertoire: "Lit scale models, painted theatrical space or shadow constructions.",
    },
    Persona {
        name: "Observational painter",
        musical_fit: "Sustained, slowly changing colour or a song centred on a place, an intimate portrait or a long look.",
        perspective: "Read a subject through neighbouring colours, the weight of an edge and changes in light. Vary how closely the viewer can discern the subject.",
        repertoire: "Thin oil glazes, opaque tempera or broken pastel colour.",
    },
    Persona {
        name: "Graphic designer",
        musical_fit: "A distinctive pattern, interruption or modular arrangement that is central to the record.",
        perspective: "Give the musical structure a wordless visual rhythm. Work with figure and ground, intervals, repetition and a deliberate break in the pattern.",
        repertoire: "Hard-edge geometry, stencil work or modular line drawing.",
    },
];

pub(super) fn draw() -> &'static Persona {
    &PERSONAS[fastrand::usize(..PERSONAS.len())]
}

#[derive(Clone, Copy)]
pub(crate) enum PersonaChoice {
    Off,
    MatchMusic,
    Assigned(&'static Persona),
}

pub(super) fn by_name(name: &str) -> Result<&'static Persona, String> {
    PERSONAS.iter().find(|artist| artist.name == name)
        .ok_or_else(|| format!("Unknown artist persona: {name}"))
}

pub(crate) fn resolve_persona(name: Option<&str>, random: bool) -> Result<PersonaChoice, String> {
    match name {
        Some("music") => Ok(PersonaChoice::MatchMusic),
        Some("random") => Ok(PersonaChoice::Assigned(draw())),
        Some("none") => Ok(PersonaChoice::Off),
        Some(name) => by_name(name).map(PersonaChoice::Assigned),
        None if random => Ok(PersonaChoice::Assigned(draw())),
        None => Ok(PersonaChoice::Off),
    }
}

impl Persona {
    pub(super) fn commission(&self) -> String {
        format!("You are the {} commissioned for this entire album series. {} Apply this point of view within the series medium and follow the evidence for this record.", self.name, self.perspective)
    }

    pub(super) fn planning_brief(&self, manual: bool) -> String {
        let commission = self.commission();
        if manual {
            format!("{commission} The listener chose the supplied style. Keep its technique and surface; interpret it through framing, light and composition.")
        } else {
            format!("{commission} Your repertoire includes: {} Choose or adapt a technique to suit this album, considering recent choices. You may work outside this repertoire.", self.repertoire)
        }
    }
}
