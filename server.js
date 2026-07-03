const express = require('express');
const cors = require('cors');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const upload = require('./middleware/upload');
const authMiddleware = require('./middleware/auth');
const { encrypt, decrypt } = require('./utils/crypto');
const { sha256 } = require('./utils/hash');
const { getSupabase } = require('./utils/supabase');
const { v4: uuidv4 } = require('uuid');

const app = express();
const PORT = process.env.PORT || 5000;
const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret';

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

const supabase = getSupabase();

// GET /api/health
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok' });
});

// POST /api/auth/register
app.post('/api/auth/register', async (req, res) => {
  try {
    const { username, email, password } = req.body;
    if (!username || !email || !password) return res.status(400).json({ error: 'Missing fields' });

    const password_hash = await bcrypt.hash(password, 10);

    const { data: user, error: userError } = await supabase
      .from('users')
      .insert({ username, email, password_hash })
      .select('id, username, email')
      .single();

    if (userError) throw userError;

    const { error: quotaError } = await supabase
      .from('quotas')
      .insert({ user_id: user.id, used_mb: 0, max_mb: 1024 });

    if (quotaError) throw quotaError;

    const token = jwt.sign({ id: user.id, email: user.email, username: user.username }, JWT_SECRET, { expiresIn: '1h' });
    res.json({ token, user });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/auth/login
app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'Missing fields' });

    const { data: user, error } = await supabase
      .from('users')
      .select('id, username, email, password_hash')
      .eq('email', email)
      .single();

    if (error || !user) return res.status(401).json({ error: 'Invalid credentials' });

    const isValid = await bcrypt.compare(password, user.password_hash);
    if (!isValid) return res.status(401).json({ error: 'Invalid credentials' });

    const token = jwt.sign({ id: user.id, email: user.email, username: user.username }, JWT_SECRET, { expiresIn: '1h' });
    delete user.password_hash;
    res.json({ token, user });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET /api/quota
app.get('/api/quota', authMiddleware, async (req, res) => {
  try {
    const { data: quota, error } = await supabase
      .from('quotas')
      .select('used_mb, max_mb')
      .eq('user_id', req.user.id)
      .single();

    if (error) throw error;
    res.json({
      used_mb: quota.used_mb,
      max_mb: quota.max_mb,
      remaining_mb: Math.max(0, quota.max_mb - quota.used_mb)
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/files/upload
app.post('/api/files/upload', authMiddleware, upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file provided' });

    const fileBuffer = req.file.buffer;
    const file_size_mb = req.file.size / (1024 * 1024);
    const sha256_hash = sha256(fileBuffer);
    
    // Check Quota
    const { data: quota, error: quotaError } = await supabase
      .from('quotas')
      .select('used_mb, max_mb')
      .eq('user_id', req.user.id)
      .single();
    if (quotaError) throw quotaError;

    if (quota.used_mb + file_size_mb > quota.max_mb) {
      return res.status(402).json({ error: 'Quota exceeded.' });
    }

    // Deduplication check
    const { data: existingFile } = await supabase
      .from('files')
      .select('id')
      .eq('owner_id', req.user.id)
      .eq('sha256_hash', sha256_hash)
      .limit(1)
      .single();

    if (existingFile) {
      return res.json({ status: 'duplicate_linked', message: 'Duplicate detected. File linked.' });
    }

    // Encrypt
    const encryptedBuffer = encrypt(fileBuffer);
    const storage_path = `${req.user.id}/${uuidv4()}_${req.file.originalname}.enc`;

    // Upload to Supabase Storage
    const { error: uploadError } = await supabase.storage
      .from('user-files')
      .upload(storage_path, encryptedBuffer, { contentType: 'application/octet-stream' });
    
    if (uploadError) throw uploadError;

    // Insert metadata
    const { data: newFile, error: fileInsertError } = await supabase
      .from('files')
      .insert({
        owner_id: req.user.id,
        file_name: req.file.originalname,
        sha256_hash,
        file_size_mb,
        mime_type: req.file.mimetype
      })
      .select('id')
      .single();
    if (fileInsertError) throw fileInsertError;

    const immutableLogEntry = { hash: sha256_hash, timestamp: new Date().toISOString() };
    const { error: metaError } = await supabase
      .from('storage_metadata')
      .insert({
        file_id: newFile.id,
        storage_path,
        is_encrypted: true,
        immutable_log_entry: immutableLogEntry
      });
    if (metaError) throw metaError;

    // Update quota
    await supabase
      .from('quotas')
      .update({ used_mb: quota.used_mb + file_size_mb })
      .eq('user_id', req.user.id);

    res.json({ status: 'success', file_id: newFile.id });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: error.message });
  }
});

// GET /api/files
app.get('/api/files', authMiddleware, async (req, res) => {
  try {
    const { data: files, error } = await supabase
      .from('files')
      .select('id, file_name, file_size_mb, uploaded_at, mime_type, storage_metadata(storage_path)')
      .eq('owner_id', req.user.id)
      .order('uploaded_at', { ascending: false });

    if (error) throw error;

    const fileList = await Promise.all(files.map(async (f) => {
      let download_url = null;
      if (f.storage_metadata && f.storage_metadata.length > 0) {
        const { data: urlData } = await supabase.storage
          .from('user-files')
          .createSignedUrl(f.storage_metadata[0].storage_path, 3600);
        download_url = urlData ? urlData.signedUrl : null;
      }
      
      return {
        id: f.id,
        file_name: f.file_name,
        size_mb: f.file_size_mb,
        uploaded_at: f.uploaded_at,
        download_url
      };
    }));

    res.json(fileList);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET /api/files/download/:file_id
app.get('/api/files/download/:file_id', authMiddleware, async (req, res) => {
  try {
    const { data: fileMeta, error } = await supabase
      .from('storage_metadata')
      .select('storage_path, files!inner(owner_id, mime_type, file_name)')
      .eq('file_id', req.params.file_id)
      .eq('files.owner_id', req.user.id)
      .single();

    if (error || !fileMeta) return res.status(404).json({ error: 'File not found' });

    // Download from supabase
    const { data: blob, error: downloadError } = await supabase.storage
      .from('user-files')
      .download(fileMeta.storage_path);
    
    if (downloadError) throw downloadError;

    const encryptedBuffer = Buffer.from(await blob.arrayBuffer());
    const plainBuffer = decrypt(encryptedBuffer);

    res.setHeader('Content-Disposition', `attachment; filename="${fileMeta.files.file_name}"`);
    res.setHeader('Content-Type', fileMeta.files.mime_type || 'application/octet-stream');
    res.setHeader('Content-Length', plainBuffer.length);
    res.send(plainBuffer);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// DELETE /api/files/:file_id
app.delete('/api/files/:file_id', authMiddleware, async (req, res) => {
  try {
    const { data: fileMeta, error: metaError } = await supabase
      .from('storage_metadata')
      .select('storage_path, files!inner(owner_id, file_size_mb)')
      .eq('file_id', req.params.file_id)
      .eq('files.owner_id', req.user.id)
      .single();

    if (metaError || !fileMeta) return res.status(404).json({ error: 'File not found' });

    // Remove from storage
    await supabase.storage.from('user-files').remove([fileMeta.storage_path]);

    // Update quota
    const { data: quota } = await supabase
      .from('quotas')
      .select('used_mb')
      .eq('user_id', req.user.id)
      .single();
    
    if (quota) {
      await supabase
        .from('quotas')
        .update({ used_mb: Math.max(0, quota.used_mb - fileMeta.files.file_size_mb) })
        .eq('user_id', req.user.id);
    }

    // Delete DB record (cascade will handle storage_metadata)
    await supabase
      .from('files')
      .delete()
      .eq('id', req.params.file_id);

    res.json({ status: 'success' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Server running on port ${PORT}`);
});
