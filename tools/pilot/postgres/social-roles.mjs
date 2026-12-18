import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { Client } from 'pg'
import { host, port } from './inventory.mjs'

const scoped = '(SELECT owner FROM ops.social_principal)'

// Temporary views expose approved edition summaries and image presence only.
// The base schemas and the production writer stay untouched.
async function projections(db) {
  await db.query(`
    CREATE TABLE ops.social_accounts (login name PRIMARY KEY, owner text NOT NULL UNIQUE);
    CREATE VIEW ops.social_principal AS SELECT owner FROM ops.social_accounts WHERE login=session_user;
    CREATE VIEW ops.social_active AS
      SELECT a.id FROM main.accounts a LEFT JOIN ops.people p ON p.id=a.id
      WHERE coalesce(p.disabled,0)=0 AND NOT EXISTS (SELECT FROM ops.deletion_requests d WHERE d.owner=a.id);
    CREATE VIEW ops.social_editions AS
      SELECT w.owner,w.id,w.creator,e.published,e.summary,e.cover IS NOT NULL AS picture,
        EXISTS(SELECT FROM ops.badges WHERE owner=w.owner AND status='approved') AS certified,
        (SELECT count(*) FROM ops.work_likes l JOIN ops.social_active a ON a.id=l.owner WHERE l.work=w.id) AS likes,
        (SELECT count(*) FROM ops.work_comments c JOIN ops.social_active a ON a.id=c.owner
          LEFT JOIN ops.work_comments parent ON parent.id=c.parent
          LEFT JOIN ops.social_active pa ON pa.id=parent.owner
          WHERE c.work=w.id AND c.state='visible'
            AND (c.parent='' OR (parent.state IN ('visible','deleted') AND pa.id IS NOT NULL))) AS comments
      FROM ops.works w JOIN ops.editions e ON e.id=w.id JOIN ops.social_active a ON a.id=w.owner
      WHERE NOT EXISTS (SELECT FROM ops.hidden h WHERE h.id=w.id);
    CREATE VIEW ops.social_people WITH (security_barrier=true) AS
      SELECT a.id AS owner,coalesce(p.handle,legacy.creator,'') AS handle,
        coalesce(p.nickname,credit.nickname,'') AS nickname,coalesce(p.theme,'lagoon') AS theme,
        coalesce(p.bio,'') AS bio,coalesce(p.url,'') AS url,
        EXISTS (SELECT FROM ops.badges WHERE owner=a.id AND status='approved') AS certified,
        p.avatar IS NOT NULL AS avatar,coalesce(p.updated,0) AS updated,
        coalesce(octet_length(g.cover)>0,false) AS cover,coalesce(g.updated,0) AS growth_updated,
        coalesce(g.layout,'editorial') AS layout,coalesce(g.pinned,'[]') AS pinned,
        coalesce(g.skills,'[]') AS skills,coalesce(g.links,'[]') AS links,coalesce(g.visibility,'public') AS visibility,
        (SELECT count(*) FROM ops.follows f JOIN ops.social_active member ON member.id=f.follower
          WHERE f.target=a.id) AS followers,
        EXISTS (SELECT FROM ops.public_collections WHERE owner=a.id)
          OR EXISTS (SELECT FROM ops.challenge_entries WHERE owner=a.id) AS unsupported,
        concat_ws('/',a.xmin,p.xmin,g.xmin,s.xmin) AS version
      FROM main.accounts a LEFT JOIN ops.people s ON s.id=a.id
      LEFT JOIN ops.profiles p ON p.owner=a.id LEFT JOIN ops.profile_growth g ON g.owner=a.id
      LEFT JOIN LATERAL (SELECT creator FROM ops.works WHERE owner=a.id ORDER BY updated,id LIMIT 1) legacy ON p.owner IS NULL
      LEFT JOIN LATERAL (SELECT summary->>'credit' AS nickname FROM ops.social_editions
        WHERE owner=a.id AND creator=legacy.creator ORDER BY published DESC,id LIMIT 1) credit ON p.owner IS NULL
      WHERE coalesce(s.disabled,0)=0 AND NOT EXISTS(SELECT FROM ops.deletion_requests WHERE owner=a.id)
        AND (a.id=${scoped} OR coalesce(g.visibility,'public')='public');
    CREATE VIEW ops.social_albums WITH (security_barrier=true) AS
      SELECT a.owner,a.id,a.title,a.blurb,a.items,a.updated,coalesce(m.visibility,'public') AS visibility
      FROM ops.albums a JOIN ops.social_people p ON p.owner=a.owner
      LEFT JOIN ops.album_meta m ON m.album=a.id
      WHERE a.owner=${scoped} OR coalesce(m.visibility,'public')='public';
  `)
}

async function protect(db) {
  await db.query(`
    REVOKE CREATE,TEMP ON DATABASE postgres FROM PUBLIC;
    REVOKE CREATE ON SCHEMA public FROM PUBLIC;
    REVOKE CONNECT ON DATABASE template1 FROM PUBLIC;
    ALTER TABLE main.accounts ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_account ON main.accounts FOR SELECT USING (id=${scoped});
    ALTER TABLE ops.people ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_status ON ops.people FOR SELECT USING (id=${scoped});
    ALTER TABLE ops.deletion_requests ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_closure ON ops.deletion_requests FOR SELECT USING (owner=${scoped});
    ALTER TABLE main.sessions ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_session ON main.sessions FOR SELECT USING (account=${scoped});
    ALTER TABLE ops.profiles ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_profile ON ops.profiles USING (owner=${scoped});
    ALTER TABLE ops.profile_growth ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_growth ON ops.profile_growth USING (owner=${scoped});
    ALTER TABLE ops.badges ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_badge ON ops.badges FOR SELECT USING (owner=${scoped});
    ALTER TABLE ops.follows ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_follows ON ops.follows USING (follower=${scoped})
      WITH CHECK (follower=${scoped} AND EXISTS (SELECT FROM ops.social_people p
        WHERE p.owner=target AND p.visibility='public' AND p.nickname<>''));
    ALTER TABLE ops.social_notices ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_notice ON ops.social_notices USING (actor=${scoped} AND kind='follow')
      WITH CHECK (actor=${scoped} AND kind='follow' AND EXISTS (SELECT FROM ops.follows f
        WHERE f.follower=actor AND f.target=ops.social_notices.target));
    ALTER TABLE ops.inbox ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_mail ON ops.inbox FOR SELECT USING (owner=${scoped});
    CREATE POLICY open_mail ON ops.inbox FOR UPDATE USING (owner=${scoped});
    CREATE POLICY delete_mail ON ops.inbox FOR DELETE USING (owner=${scoped});
    CREATE POLICY notify ON ops.inbox FOR INSERT WITH CHECK (kind='follow' AND label='有新关注'
      AND EXISTS (SELECT FROM ops.social_notices n WHERE n.actor=${scoped} AND n.target=ops.inbox.owner
        AND n.kind='follow' AND n.sent<=ops.inbox.sent AND n.xmin=pg_current_xact_id()::xid));

    CREATE FUNCTION ops.trim_social_mail() RETURNS trigger LANGUAGE plpgsql
      SECURITY DEFINER SET search_path=pg_catalog AS $$
      BEGIN
        DELETE FROM ops.inbox WHERE owner=NEW.owner AND id<=(
          SELECT id FROM ops.inbox WHERE owner=NEW.owner ORDER BY id DESC OFFSET 300 LIMIT 1);
        RETURN NULL;
      END; $$;
    REVOKE ALL ON FUNCTION ops.trim_social_mail() FROM PUBLIC;
    CREATE TRIGGER trim_social_mail AFTER INSERT ON ops.inbox
      FOR EACH ROW WHEN (NEW.kind='follow') EXECUTE FUNCTION ops.trim_social_mail();
  `)
}

async function grant(db, owner) {
  const user='social_'+randomBytes(12).toString('hex'), password=randomBytes(32).toString('hex')
  await db.query('INSERT INTO ops.social_accounts VALUES ($1,$2)', [user,owner])
  // Only identifiers and secrets generated immediately above are interpolated.
  await db.query(`
    CREATE ROLE ${user} LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE
      NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 3;
    GRANT USAGE ON SCHEMA main,ops TO ${user};
    GRANT SELECT ON ops.social_principal,ops.social_people,ops.social_editions,ops.social_albums TO ${user};
    GRANT SELECT(id) ON main.accounts TO ${user};
    GRANT SELECT(digest,expires,account,xmin) ON main.sessions TO ${user};
    GRANT SELECT(id,disabled,xmin) ON ops.people TO ${user};
    GRANT SELECT(owner) ON ops.deletion_requests TO ${user};
    GRANT SELECT(id,revision), UPDATE(revision) ON ops.settings TO ${user};
    GRANT SELECT(owner,updated,nickname,bio,url,theme), INSERT(owner,handle,nickname,bio,url,theme,updated),
      UPDATE(nickname,bio,url,theme,updated) ON ops.profiles TO ${user};
    GRANT SELECT(owner,layout,pinned,skills,links,visibility,updated), INSERT(owner,layout,pinned,skills,links,visibility,updated),
      UPDATE(layout,pinned,skills,links,visibility,updated) ON ops.profile_growth TO ${user};
    GRANT SELECT(owner,status,proof,note,reason,updated) ON ops.badges TO ${user};
    GRANT SELECT, INSERT(follower,target,since), DELETE ON ops.follows TO ${user};
    GRANT SELECT(target,actor,kind,sent,xmin), INSERT(target,actor,kind,sent), UPDATE(sent) ON ops.social_notices TO ${user};
    GRANT SELECT, INSERT(owner,kind,label,text,target,sent), UPDATE(opened), DELETE ON ops.inbox TO ${user};
  `)
  const restricted = new Client({host,port,user,password,database:'postgres',ssl:false,connectionTimeoutMillis:4000})
  try {
    await restricted.connect()
    await restricted.query('BEGIN')
    for (const sql of [
      'CREATE TEMP TABLE forbidden(id int)', 'CREATE TABLE public.forbidden(id int)',
      'SELECT login FROM main.accounts', 'SELECT state FROM main.accounts', 'SELECT password_hash FROM main.accounts',
      'SELECT address FROM ops.emails', 'SELECT code FROM ops.editions', 'SELECT summary FROM ops.works',
      'SELECT avatar FROM ops.profiles','SELECT cover FROM ops.profile_growth','SELECT token_hash FROM ops.deletion_requests',
      'DELETE FROM main.sessions WHERE false', 'UPDATE ops.people SET disabled=0 WHERE false',
      'UPDATE ops.settings SET registration=0 WHERE false','UPDATE ops.inbox SET text=text WHERE false',
      'UPDATE ops.profiles SET handle=handle WHERE false', 'DELETE FROM ops.social_notices WHERE false',
      "INSERT INTO ops.inbox(owner,kind,label,text,target,sent) VALUES ('outside','follow','有新关注','','',1)",
    ]) {
      await restricted.query('SAVEPOINT denied')
      await assert.rejects(restricted.query(sql), {code:'42501'})
      await restricted.query('ROLLBACK TO SAVEPOINT denied')
    }
    for (const sql of [
      'SELECT id FROM main.accounts WHERE id<>$1', 'SELECT id FROM ops.people WHERE id<>$1',
      'SELECT account FROM main.sessions WHERE account<>$1', 'SELECT proof FROM ops.badges WHERE owner<>$1',
      'SELECT text FROM ops.inbox WHERE owner<>$1', 'UPDATE ops.inbox SET opened=1 WHERE owner<>$1',
      'DELETE FROM ops.inbox WHERE owner<>$1', 'DELETE FROM ops.follows WHERE follower<>$1',
      'UPDATE ops.profiles SET updated=1 WHERE owner<>$1',
    ]) assert.equal((await restricted.query(sql,[owner])).rowCount,0)
    await restricted.query('ROLLBACK')
  } finally {await restricted.end()}
  return {user,password}
}

export async function provision(db) {
  await projections(db)
  await protect(db)
  const roles={author:await grant(db,'author'),fan:await grant(db,'fan')}
  // The denied inserts above consume identity values before row security
  // rejects them. Align the two fresh seeds before the first business call.
  await db.query("SELECT setval('ops.inbox_id_seq',max(id)) FROM ops.inbox")
  return roles
}
