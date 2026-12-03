import express from 'express';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import readProperty from '../configuration/readConfiguration.js';
import { getUserByUsername } from '../users/getUser.js';

const router = express.Router();
const SECRET_KEY = readProperty('server.secretKey');

// Los usuarios se dan de alta en POST /usuarios (routes/usuarios.js), que exige ser admin.

router.post('/loginuser', async (req, res) => {
    const { username, password } = req.body;
    const user = await getUserByUsername(username).then((value) => { return value });

    if (!user) {
        return res.status(401).json({ message: 'Credenciales inválidas' });
    }

    const match = await bcrypt.compare(password, user.password);
    if (!match) {
        return res.status(401).json({ message: 'Credenciales inválidas' });
    }

    const token = jwt.sign({ id: user.id, role: user.role }, SECRET_KEY, { expiresIn: '1h' });
    return res.json({ message: 'Login correcto', token });
});

export default router;
