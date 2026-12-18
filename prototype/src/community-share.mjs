import { collectionSummary, featureSummary, profileSummary, projectSummary, summaryTags, workSummary } from '../../liquid-glass/src/site/share-summary.ts'

// Only approved, currently visible public summaries are passed to these helpers.
// Do not embed draft code, private user data, or third-party media in the page.
const escape = s => s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  .replaceAll('"','&quot;').replaceAll("'",'&#39;')
const query = work => '?item='+encodeURIComponent(work.id)
const featureLink=feature=>'?tab=picks&feature='+encodeURIComponent(feature.id)
const languages=['','/en','/ja','/ko','/tr']
const local = path => path.split('/').length > 2 ? path.split('/')[1] : 'zh'

export function sharingHead(html, work, origin, path) {
  return headFor(html, origin, local(path), workSummary(local(path), work))
}

export function featureHead(html, feature, origin, path) {
  return headFor(html, origin, local(path), featureSummary(local(path), feature))
}

export function profileHead(html, profile, albumId, origin, path) {
  return headFor(html, origin, local(path), profileSummary(local(path), profile, albumId))
}

export function collectionHead(html, hub, id, origin, path) {
  return headFor(html, origin, local(path), collectionSummary(local(path), hub, id))
}

export function projectHead(html, project, origin, path) {
  return headFor(html, origin, local(path), projectSummary(local(path), project))
}

function headFor(html, origin, locale, summary) {
  const end = html.indexOf('</head>')
  if (end < 0 || !summary) return html
  const source = html.slice(0, end)
  // Reuse the public build's own hashed Swan artwork. A public server's
  // configured HTTPS origin always wins over the local walkthrough.
  const art = source.match(/<meta property="og:image" content="(https?:\/\/[^"/]+)(\/assets\/crystal-1152-[\w-]+\.webp)"/)
  const base = origin.startsWith('https://') ? origin : art?.[1] || origin
  const tags = summaryTags(summary, locale, art?.[2] || '/apple-touch-icon.png', base)
  // These are the fixed fields emitted by ShareHead. Keep unrelated metadata,
  // scripts and the page body untouched, including for older static builds.
  const head = source
    .replace(/<title>[^<]*<\/title>/gi, '')
    .replace(/<meta (?:name="(?:description|twitter:(?:card|title|description|image(?::alt)?))"|property="og:(?:title|description|url|locale|image(?::(?:alt|type|width|height))?)")[^>]*>/gi, '')
    .replace(/<link rel="(?:canonical"|alternate" hrefLang="[^"]*")[^>]*>/gi, '')
  const element = (name, attrs) => '<' + name + Object.entries(attrs)
    .map(([key, value]) => ' ' + key + '="' + escape(value) + '"').join('') + '/>'
  return head + '<title>' + escape(tags.title) + '</title>' +
    tags.meta.map(tag => element('meta', tag)).join('') +
    tags.links.map(tag => element('link', tag)).join('') + html.slice(end)
}

export function withCommunityLinks(xml, works, origin, feature=null) {
  if(!works.length&&!feature) return xml
  const entries=[]
  if(feature)for(const prefix of languages){
    const link=escape(origin+prefix+'/community'+featureLink(feature))
    entries.push('  <url><loc>'+link+'</loc></url>\n')
  }
  for (const work of works) {
    const date=new Date(work.published).toISOString()
    for(const prefix of languages) {
      const link=escape(origin+prefix+'/community'+query(work))
      entries.push('  <url><loc>'+link+'</loc><lastmod>'+date+'</lastmod></url>\n')
    }
  }
  return xml.replace('</urlset>',()=>entries.join('')+'</urlset>')
}
