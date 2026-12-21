#!/usr/bin/env python3
"""Aplicația s-a numit «Canal Agenti». Căile vechi, scrise în hook-uri și configurații, duc la cele noi."""
import os
import sys

nou = os.path.abspath(__file__).replace("/Canal Agenti/", "/AITalk/")
os.execv(sys.executable, [sys.executable, nou] + sys.argv[1:])
