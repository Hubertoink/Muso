use crate::R;
use std::path::Path;

#[derive(Debug, PartialEq, Eq)]
pub enum Update { Written, Unchanged, Busy }

pub fn update(path: &Path, edit: impl FnOnce(&mut id3::Tag) -> bool) -> R<Update> {
    use id3::Tag;
    use lofty::config::ParseOptions;
    use lofty::file::AudioFile;
    use lofty::mpeg::MpegFile;
    use std::io::Seek;

    let path = path.canonicalize().map_err(crate::err)?;
    let mut source = std::fs::File::open(&path).map_err(crate::err)?;
    let metadata = source.metadata().map_err(crate::err)?;
    MpegFile::read_from(&mut source, ParseOptions::new().read_tags(false)).map_err(crate::err)?;
    source.rewind().map_err(crate::err)?;
    let mut tag = id3::no_tag_ok(id3::v1v2::read_from(&mut source)).map_err(crate::err)?.unwrap_or_else(Tag::new);
    if !edit(&mut tag) { return Ok(Update::Unchanged); }
    if metadata.permissions().readonly() { return Err("File is read-only".into()); }
    source.rewind().map_err(crate::err)?;
    // Replace the original only after its complete tagged copy is on disk.
    let mut copy = tempfile::NamedTempFile::new_in(path.parent().ok_or("Missing parent folder")?).map_err(crate::err)?;
    let file = copy.as_file_mut();
    std::io::copy(&mut source, file).map_err(crate::err)?;
    drop(source);
    file.rewind().map_err(crate::err)?;
    tag.write_to_file(&mut *file, tag.version()).map_err(crate::err)?;
    file.set_permissions(metadata.permissions()).map_err(crate::err)?;
    file.sync_all().map_err(crate::err)?;
    let current = std::fs::metadata(&path).map_err(crate::err)?;
    if current.len() != metadata.len() || current.modified().ok() != metadata.modified().ok() {
        return Err("File changed while updating its tags".into());
    }
    match copy.persist(&path) {
        Ok(_) => Ok(Update::Written),
        Err(e) if cfg!(windows) && matches!(e.error.raw_os_error(), Some(5 | 32 | 33)) => Ok(Update::Busy),
        Err(e) => Err(crate::err(e)),
    }
}
